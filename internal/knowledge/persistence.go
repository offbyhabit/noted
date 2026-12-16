package knowledge

import (
	"context"
	"database/sql"

	"noted/internal/search"
	"noted/internal/storage"
)

// The synchronization envelope and its relational projection commit together.
// Individual node and edge revisions advance only when their values change.
func save(ctx context.Context, tx *sql.Tx, owner string, graph storage.Record) error {
	data := string(graph.Data)
	if _, err := tx.ExecContext(ctx, `DELETE FROM knowledge_relationships r WHERE owner=$1 AND graph=$2
		AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements($3::jsonb->'relationships') e WHERE r.id=(e->>'id')::uuid)`,
		owner, graph.ID, data); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM knowledge_nodes n WHERE owner=$1 AND graph=$2
		AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements($3::jsonb->'nodes') item WHERE n.id=(item->>'id')::uuid)`,
		owner, graph.ID, data); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO knowledge_nodes(owner,graph,id,revision,data)
		SELECT $1,$2,(item->>'id')::uuid,$4,item - 'x' - 'y'
		FROM jsonb_array_elements($3::jsonb->'nodes') item
		ON CONFLICT (owner,graph,id) DO UPDATE SET revision=excluded.revision,data=excluded.data
		WHERE knowledge_nodes.data IS DISTINCT FROM excluded.data`, owner, graph.ID, data, graph.Revision); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO knowledge_relationships(owner,graph,id,source,target,revision,data)
		SELECT $1,$2,(item->>'id')::uuid,(item->>'source')::uuid,(item->>'target')::uuid,$4,item
		FROM jsonb_array_elements($3::jsonb->'relationships') item
		ON CONFLICT (owner,graph,id) DO UPDATE SET source=excluded.source,target=excluded.target,
			revision=excluded.revision,data=excluded.data
		WHERE knowledge_relationships.data IS DISTINCT FROM excluded.data`, owner, graph.ID, data, graph.Revision); err != nil {
		return err
	}
	if err := projectLinks(ctx, tx, owner, graph.ID, data); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO knowledge_graph_config(owner,graph,data)
		VALUES ($1,$2,$3::jsonb->'config')
		ON CONFLICT (owner,graph) DO UPDATE SET data=excluded.data`, owner, graph.ID, data); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, `INSERT INTO knowledge_graph_layout(owner,graph,viewport,positions)
		SELECT $1,$2,$3::jsonb->'viewport',
			COALESCE(jsonb_object_agg(n->>'id',jsonb_build_object('x',n->'x','y',n->'y')), '{}'::jsonb)
		FROM jsonb_array_elements($3::jsonb->'nodes') n
		ON CONFLICT (owner,graph) DO UPDATE SET viewport=excluded.viewport,positions=excluded.positions`, owner, graph.ID, data)
	return err
}

func projectLinks(ctx context.Context, tx *sql.Tx, owner, id, data string) error {
	if _, err := tx.ExecContext(ctx, `DELETE FROM knowledge_sources WHERE owner=$1 AND graph=$2`, owner, id); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM knowledge_node_tags WHERE owner=$1 AND graph=$2`, owner, id); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO knowledge_sources(owner,graph,node,note)
		SELECT $1,$2,(n->>'id')::uuid,notes.id
		FROM jsonb_array_elements($3::jsonb->'nodes') n
		CROSS JOIN LATERAL jsonb_array_elements_text(n->'noteIds') link
		JOIN notes ON notes.owner=$1 AND notes.id=link::uuid`, owner, id, data); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, `INSERT INTO knowledge_node_tags(owner,graph,node,tag)
		SELECT $1,$2,(n->>'id')::uuid,tags.id
		FROM jsonb_array_elements($3::jsonb->'nodes') n
		CROSS JOIN LATERAL jsonb_array_elements_text(n->'tagIds') link
		JOIN tags ON tags.owner=$1 AND tags.id=link::uuid`, owner, id, data)
	return err
}

// Index reads only the requested account and graph in a consistent snapshot.
func Index(ctx context.Context, db *sql.DB, owner, id string) (*search.GraphIndex, int64, error) {
	tx, err := db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	if err != nil {
		return nil, 0, err
	}
	defer tx.Rollback()
	var revision int64
	if err := tx.QueryRowContext(ctx, `SELECT revision FROM knowledge_graphs WHERE owner=$1 AND id=$2`, owner, id).Scan(&revision); err != nil {
		return nil, 0, err
	}
	rows, err := tx.QueryContext(ctx, `SELECT id FROM knowledge_nodes WHERE owner=$1 AND graph=$2 ORDER BY id`, owner, id)
	if err != nil {
		return nil, 0, err
	}
	var nodes []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return nil, 0, err
		}
		nodes = append(nodes, id)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, 0, err
	}
	if err := rows.Close(); err != nil {
		return nil, 0, err
	}
	rows, err = tx.QueryContext(ctx, `SELECT id,source,target,data->>'type',(data->>'bidirectional')::boolean
		FROM knowledge_relationships WHERE owner=$1 AND graph=$2 ORDER BY id`, owner, id)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	var links []search.GraphLink
	for rows.Next() {
		var link search.GraphLink
		if err := rows.Scan(&link.ID, &link.Source, &link.Target, &link.Type, &link.Bidirectional); err != nil {
			return nil, 0, err
		}
		links = append(links, link)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, err
	}
	return search.NewGraphIndex(nodes, links), revision, nil
}

func CountNodes(ctx context.Context, db *sql.DB, owner string) (int, error) {
	var count int
	err := db.QueryRowContext(ctx, "SELECT count(*) FROM knowledge_nodes WHERE owner=$1", owner).Scan(&count)
	return count, err
}
