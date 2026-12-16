package retrieval

import (
	"context"
	"database/sql"
	"encoding/json"
	"slices"
	"strings"

	"noted/internal/knowledge"
	"noted/internal/search"
)

type graph struct {
	ID, Title, Description string
	Revision               int64
	Nodes                  map[string]graphNode
	Links                  map[string]knowledge.Relationship
	Adjacency              *search.GraphIndex
}

type graphNode struct {
	knowledge.Node
	Revision int64
}

func readGraphs(ctx context.Context, tx *sql.Tx, owner string, w workspace) (map[string]*graph, error) {
	graphs := make(map[string]*graph, len(w.graphs))
	if len(w.graphs) == 0 {
		return graphs, nil
	}
	rows, err := tx.QueryContext(ctx, `SELECT id,revision,data->>'title',data->>'description'
		FROM knowledge_graphs WHERE owner=$1 AND id=ANY($2::uuid[])`, owner, w.graphs)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		g := &graph{Nodes: make(map[string]graphNode), Links: make(map[string]knowledge.Relationship)}
		if err := rows.Scan(&g.ID, &g.Revision, &g.Title, &g.Description); err != nil {
			rows.Close()
			return nil, err
		}
		graphs[g.ID] = g
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()
	if err := readNodes(ctx, tx, owner, w, graphs); err != nil {
		return nil, err
	}
	return graphs, readEdges(ctx, tx, owner, w, graphs)
}

func readNodes(ctx context.Context, tx *sql.Tx, owner string, w workspace, graphs map[string]*graph) error {
	rows, err := tx.QueryContext(ctx, `SELECT n.graph,n.revision,n.data - 'instructions',COALESCE((
		SELECT jsonb_agg(s.note ORDER BY s.note) FROM knowledge_sources s
		WHERE s.owner=n.owner AND s.graph=n.graph AND s.node=n.id),'[]'::jsonb)
		FROM knowledge_nodes n WHERE n.owner=$1 AND n.graph=ANY($2::uuid[])
		AND ($3='' OR EXISTS (SELECT 1 FROM knowledge_node_tags t WHERE t.owner=n.owner AND t.graph=n.graph AND t.node=n.id AND t.tag::text=$3))`,
		owner, w.graphs, w.tag)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var graphID string
		var node graphNode
		var data, links []byte
		if err := rows.Scan(&graphID, &node.Revision, &data, &links); err != nil {
			return err
		}
		if err := json.Unmarshal(data, &node.Node); err != nil {
			return err
		}
		if err := json.Unmarshal(links, &node.NoteIDs); err != nil {
			return err
		}
		graphs[graphID].Nodes[node.ID] = node
	}
	return rows.Err()
}

func readEdges(ctx context.Context, tx *sql.Tx, owner string, w workspace, graphs map[string]*graph) error {
	rows, err := tx.QueryContext(ctx, `SELECT graph,data FROM knowledge_relationships
		WHERE owner=$1 AND graph=ANY($2::uuid[]) ORDER BY graph,id`, owner, w.graphs)
	if err != nil {
		return err
	}
	defer rows.Close()
	links := make(map[string][]search.GraphLink, len(graphs))
	for rows.Next() {
		var graphID string
		var data []byte
		if err := rows.Scan(&graphID, &data); err != nil {
			return err
		}
		var edge knowledge.Relationship
		if err := json.Unmarshal(data, &edge); err != nil {
			return err
		}
		g := graphs[graphID]
		if _, ok := g.Nodes[edge.Source]; !ok {
			continue
		}
		if _, ok := g.Nodes[edge.Target]; !ok {
			continue
		}
		g.Links[edge.ID] = edge
		links[graphID] = append(links[graphID], search.GraphLink{
			ID: edge.ID, Type: edge.Type, Source: edge.Source, Target: edge.Target, Bidirectional: edge.Bidirectional,
		})
	}
	for id, g := range graphs {
		nodes := make([]string, 0, len(g.Nodes))
		for node := range g.Nodes {
			nodes = append(nodes, node)
		}
		g.Adjacency = search.NewGraphIndex(nodes, links[id])
	}
	return rows.Err()
}

type ranked struct {
	Ref
	Revision int64
	Score    float64
	Exact    bool
}

func graphLexical(ctx context.Context, w workspace, graphs map[string]*graph, query string, limit int) ([]ranked, error) {
	index := search.NewLexical(32 << 20)
	refs := make(map[string]Ref)
	revisions := make(map[string]int64)
	put := func(ref Ref, revision int64, title, body string, topics []string) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		key := ref.Graph + "/" + ref.ID
		refs[key], revisions[key] = ref, revision
		return index.Put(search.Document{ID: key, Revision: revision, Title: title, Body: body, Tags: topics})
	}
	for id, g := range graphs {
		if w.tag == "" {
			if err := put(Ref{Kind: "graph", ID: id}, g.Revision, g.Title, g.Description, nil); err != nil {
				return nil, err
			}
		}
		for nodeID, node := range g.Nodes {
			if err := put(Ref{Kind: "node", ID: nodeID, Graph: id}, node.Revision, node.Title,
				node.Description+"\n"+node.Markdown, []string{node.Type, node.Group}); err != nil {
				return nil, err
			}
		}
	}
	hits, err := index.Search(ctx, query, search.Filter{MatchAny: true}, limit, 0)
	if err != nil {
		return nil, err
	}
	result := make([]ranked, 0, len(hits))
	exactID := make(map[Ref]bool)
	for key, ref := range refs {
		if search.ExactIdentifier(query, ref.ID) {
			exactID[ref] = true
			result = append(result, ranked{Ref: ref, Revision: revisions[key], Exact: true})
		}
	}
	for _, hit := range hits {
		if ref := refs[hit.ID]; !exactID[ref] {
			result = append(result, ranked{Ref: ref, Revision: hit.Revision, Score: hit.Score, Exact: hit.Exact})
		}
	}
	slices.SortFunc(result, compareRanked)
	return result[:min(len(result), limit)], nil
}

func compareRanked(a, b ranked) int {
	if a.Exact != b.Exact {
		if a.Exact {
			return -1
		}
		return 1
	}
	if a.Score > b.Score {
		return -1
	}
	if a.Score < b.Score {
		return 1
	}
	return compareRefs(a.Ref, b.Ref)
}

func compareRefs(a, b Ref) int {
	if c := strings.Compare(a.Kind, b.Kind); c != 0 {
		return c
	}
	if c := strings.Compare(a.Graph, b.Graph); c != 0 {
		return c
	}
	return strings.Compare(a.ID, b.ID)
}
