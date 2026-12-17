package retrieval

import (
	"context"
	"database/sql"
	"errors"
	"slices"

	"noted/internal/storage"
)

type workspace struct {
	graphs  []string
	limited bool
	notes   map[string]bool // nil permits all notes in the allowed folders
	folders map[string]bool
	tag     string
	permit  func(string, string) bool
}

func readScope(ctx context.Context, tx *sql.Tx, owner string, scope Scope, enableGraphs bool) (workspace, error) {
	w := workspace{graphs: []string{}, tag: scope.Tag}
	if scope.Tag != "" {
		if err := storage.Exists(ctx, tx, "tags", owner, scope.Tag); err != nil {
			if errors.Is(err, storage.ErrMissing) {
				return w, ErrScope
			}
			return w, err
		}
	}
	if len(scope.Graphs) > 0 && !enableGraphs {
		return w, ErrScope
	}
	if enableGraphs && (len(scope.Graphs) > 0 || len(scope.Notes)+len(scope.Folders) == 0) {
		if len(scope.Graphs) == 0 {
			ids, err := readIDs(ctx, tx, `SELECT id FROM knowledge_graphs WHERE owner=$1 ORDER BY updated_at DESC,id LIMIT $2`, owner, maxGraphs+1)
			if err != nil {
				return w, err
			}
			w.limited, w.graphs = len(ids) > maxGraphs, ids[:min(len(ids), maxGraphs)]
		} else {
			ids, err := readIDs(ctx, tx, `SELECT id FROM knowledge_graphs WHERE owner=$1 AND id=ANY($2::uuid[]) ORDER BY id`, owner, scope.Graphs)
			if err != nil {
				return w, err
			}
			if len(ids) != len(scope.Graphs) {
				return w, ErrScope
			}
			w.graphs = ids
		}
	}
	if len(scope.Notes) > 0 {
		ids, err := readIDs(ctx, tx, `SELECT id FROM notes WHERE owner=$1 AND id=ANY($2::uuid[]) AND data->>'state'='active'`, owner, scope.Notes)
		if err != nil {
			return w, err
		}
		if len(ids) != len(scope.Notes) {
			return w, ErrScope
		}
		w.notes = idSet(ids)
	} else if len(scope.Graphs) > 0 && len(scope.Folders) == 0 {
		ids, err := readIDs(ctx, tx, `SELECT DISTINCT note FROM knowledge_sources WHERE owner=$1 AND graph=ANY($2::uuid[])`, owner, w.graphs)
		if err != nil {
			return w, err
		}
		w.notes = idSet(ids)
	}
	if len(scope.Folders) > 0 {
		roots, err := readIDs(ctx, tx, `SELECT id FROM folders WHERE owner=$1 AND id=ANY($2::uuid[])`, owner, scope.Folders)
		if err != nil {
			return w, err
		}
		if len(roots) != len(scope.Folders) {
			return w, ErrScope
		}
		w.folders, err = folderTree(ctx, tx, owner, roots)
		if err != nil {
			return w, err
		}
	}
	return w, nil
}

func readIDs(ctx context.Context, tx *sql.Tx, query string, args ...any) ([]string, error) {
	rows, err := tx.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	ids := []string{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

func idSet(ids []string) map[string]bool {
	set := make(map[string]bool, len(ids))
	for _, id := range ids {
		set[id] = true
	}
	return set
}

func (w workspace) allowNote(id, folder string) bool {
	return (w.notes == nil || w.notes[id]) && (w.folders == nil || w.folders[folder]) && (w.permit == nil || w.permit(id, folder))
}

func (w workspace) allowsTag(tags []string) bool { return w.tag == "" || slices.Contains(tags, w.tag) }

func folderTree(ctx context.Context, tx *sql.Tx, owner string, roots []string) (map[string]bool, error) {
	ids, err := readIDs(ctx, tx, `WITH RECURSIVE tree(id) AS (
		SELECT unnest($2::uuid[]) UNION SELECT f.id FROM folders f JOIN tree t ON t.id=f.parent_id WHERE f.owner=$1
	) SELECT id FROM tree LIMIT $3`, owner, roots, maxNestedFolders+1)
	if err != nil {
		return nil, err
	}
	if len(ids) > maxNestedFolders {
		return nil, ErrInput
	}
	return idSet(ids), nil
}
