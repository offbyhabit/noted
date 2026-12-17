package retrieval

import (
	"context"
	"database/sql"
	"slices"
)

// ValidateGrants requires explicit account-owned sources when issuing read
// access. Effective permissions are resolved again on every use.
func ValidateGrants(ctx context.Context, tx *sql.Tx, owner string, grant Scope, graphsEnabled bool) error {
	if len(grant.Graphs)+len(grant.Folders)+len(grant.Notes) == 0 || grant.Tag != "" ||
		!validIDs(grant.Graphs, maxGraphs) || !validIDs(grant.Folders, maxFolders) || !validIDs(grant.Notes, maxNotes) {
		return ErrInput
	}
	_, err := readScope(ctx, tx, owner, grant, graphsEnabled)
	return err
}

func readGrantedScope(ctx context.Context, tx *sql.Tx, owner string, request, grant Scope, enabled bool) (workspace, error) {
	if len(grant.Graphs)+len(grant.Folders)+len(grant.Notes) == 0 {
		return workspace{}, ErrScope
	}
	graphs, err := currentGrantedGraphs(ctx, tx, owner, grant.Graphs, enabled)
	if err != nil {
		return workspace{}, err
	}
	links := idSet(grant.Notes)
	if len(graphs) > 0 {
		notes, err := readIDs(ctx, tx, `SELECT DISTINCT note FROM knowledge_sources WHERE owner=$1 AND graph=ANY($2::uuid[])`, owner, graphs)
		if err != nil {
			return workspace{}, err
		}
		for _, id := range notes {
			links[id] = true
		}
	}
	folders, err := currentGrantedFolders(ctx, tx, owner, grant.Folders)
	if err != nil {
		return workspace{}, err
	}
	for _, id := range request.Graphs {
		if !slices.Contains(graphs, id) {
			return workspace{}, ErrScope
		}
	}
	for _, id := range request.Folders {
		if !folders[id] {
			return workspace{}, ErrScope
		}
	}
	permit := func(id, folder string) bool { return links[id] || folders[folder] }
	if err := checkRequestedNotes(ctx, tx, owner, request.Notes, permit); err != nil {
		return workspace{}, err
	}
	defaultScope := len(request.Graphs)+len(request.Notes)+len(request.Folders) == 0
	if defaultScope {
		request.Graphs = graphs
	}
	tag := request.Tag
	// Treat a tag as a filter value, without exposing tag existence outside the
	// token's granted sources through a validation error.
	request.Tag = ""
	w, err := readScope(ctx, tx, owner, request, len(graphs) > 0)
	if err != nil {
		return workspace{}, err
	}
	if defaultScope {
		w.notes = nil
	}
	w.tag, w.permit = tag, permit
	return w, nil
}

func currentGrantedGraphs(ctx context.Context, tx *sql.Tx, owner string, ids []string, enabled bool) ([]string, error) {
	if !enabled || len(ids) == 0 {
		return nil, nil
	}
	return readIDs(ctx, tx, `SELECT id FROM knowledge_graphs WHERE owner=$1 AND id=ANY($2::uuid[]) ORDER BY id`, owner, ids)
}

func currentGrantedFolders(ctx context.Context, tx *sql.Tx, owner string, ids []string) (map[string]bool, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	roots, err := readIDs(ctx, tx, `SELECT id FROM folders WHERE owner=$1 AND id=ANY($2::uuid[])`, owner, ids)
	if err != nil || len(roots) == 0 {
		return nil, err
	}
	return folderTree(ctx, tx, owner, roots)
}

func checkRequestedNotes(ctx context.Context, tx *sql.Tx, owner string, ids []string, permit func(string, string) bool) error {
	if len(ids) == 0 {
		return nil
	}
	rows, err := tx.QueryContext(ctx, `SELECT id,coalesce(folder_id::text,'') FROM notes
		WHERE owner=$1 AND id=ANY($2::uuid[]) AND data->>'state'='active'`, owner, ids)
	if err != nil {
		return err
	}
	defer rows.Close()
	var count int
	for rows.Next() {
		var id, folder string
		if err := rows.Scan(&id, &folder); err != nil {
			return err
		}
		if !permit(id, folder) {
			return ErrScope
		}
		count++
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if count != len(ids) {
		return ErrScope
	}
	return nil
}
