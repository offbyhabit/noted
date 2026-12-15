package search

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"noted/internal/notes"
	"noted/internal/storage"
)

const maxIncrementalNotes = 256

func (a *accountIndex) refresh(ctx context.Context, tx *sql.Tx, owner string) error {
	start := time.Now()
	var latest int64
	if err := tx.QueryRowContext(ctx, `SELECT COALESCE(
		(SELECT last_sequence FROM sync_counters WHERE owner=$1),0)`, owner).Scan(&latest); err != nil {
		return a.failed(err)
	}
	if a.index != nil && a.cursor == latest {
		return nil
	}
	// A memory limit remains in effect until authoritative source data changes.
	if a.diagnostics.Status == "limited" && latest == a.limitedAt {
		return ErrMemoryLimit
	}
	var ids []string
	var err error
	rebuild := a.index == nil || latest < a.cursor || latest-a.cursor > maxIncrementalNotes
	if !rebuild {
		ids, err = affectedNotes(ctx, tx, owner, a.cursor)
		if err != nil {
			return a.failed(err)
		}
		rebuild = len(ids) > maxIncrementalNotes
	}
	if rebuild {
		a.index = NewLexical(a.diagnostics.MemoryLimitBytes)
	}
	var count int
	if rebuild || len(ids) != 0 {
		count, err = loadNotes(ctx, tx, owner, a.index, ids, rebuild)
		if !rebuild && errors.Is(err, ErrMemoryLimit) {
			// A growing note may be processed before a shrinking or deleted
			// note in the same batch. Rebuild from the final snapshot.
			a.index = NewLexical(a.diagnostics.MemoryLimitBytes)
			count, err = loadNotes(ctx, tx, owner, a.index, nil, true)
		}
		if err != nil {
			if errors.Is(err, ErrMemoryLimit) {
				a.limitedAt = latest
			}
			return a.failed(err)
		}
		a.generation++
		clear(a.cache)
		a.diagnostics.DocumentsPerSecond = float64(count) / time.Since(start).Seconds()
	}
	a.cursor = latest
	a.diagnostics.Status = "ready"
	return nil
}

func (a *accountIndex) failed(err error) error {
	a.index = nil
	a.cursor = 0
	clear(a.cache)
	if !errors.Is(err, context.Canceled) {
		a.diagnostics.RefreshFailures++
	}
	a.diagnostics.Status = "error"
	if errors.Is(err, ErrMemoryLimit) {
		a.diagnostics.Status = "limited"
	}
	return err
}

func affectedNotes(ctx context.Context, tx *sql.Tx, owner string, cursor int64) ([]string, error) {
	rows, err := tx.QueryContext(ctx, `WITH changes AS (
		SELECT record->>'kind' AS kind, (record->>'id')::uuid AS id
		FROM change_log WHERE owner=$1 AND sequence>$2 AND record->>'kind' IN ('notes','tags')
	)
	SELECT id FROM changes WHERE kind='notes'
	UNION
	SELECT nt.note FROM changes c JOIN note_tags nt ON c.kind='tags' AND nt.owner=$1 AND nt.tag=c.id
	LIMIT $3`, owner, cursor, maxIncrementalNotes+1)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

func loadNotes(ctx context.Context, tx *sql.Tx, owner string, index *Lexical, ids []string, rebuild bool) (int, error) {
	query := `SELECT n.id,n.revision,n.data,(
		SELECT COALESCE(jsonb_agg(t.data->>'name'), '[]'::jsonb)
		FROM note_tags nt JOIN tags t ON t.owner=nt.owner AND t.id=nt.tag
		WHERE nt.owner=n.owner AND nt.note=n.id)
		FROM notes n WHERE n.owner=$1 AND n.data->>'state'='active'`
	args := []any{owner}
	if !rebuild {
		query += ` AND n.id=ANY($2::text[]::uuid[])`
		args = append(args, ids)
	}
	rows, err := tx.QueryContext(ctx, query, args...)
	if err != nil {
		return 0, err
	}
	defer rows.Close()
	missing := make(map[string]struct{}, len(ids))
	for _, id := range ids {
		missing[id] = struct{}{}
	}
	var count int
	for rows.Next() {
		if err := ctx.Err(); err != nil {
			return count, err
		}
		var doc Document
		var raw, tags []byte
		if err := rows.Scan(&doc.ID, &doc.Revision, &raw, &tags); err != nil {
			return count, err
		}
		var data notes.Data
		if err := json.Unmarshal(raw, &data); err != nil {
			return count, err
		}
		if err := json.Unmarshal(tags, &doc.Tags); err != nil {
			return count, err
		}
		doc.Title, doc.Body, doc.Folder, doc.TagIDs, doc.Favorite = data.Title, data.Body, data.FolderID, data.TagIDs, data.Favorite
		if err := index.Put(doc); err != nil {
			return count, err
		}
		delete(missing, doc.ID)
		count++
	}
	if err := rows.Err(); err != nil {
		return count, err
	}
	for id := range missing {
		index.Delete(id)
	}
	return count, nil
}

func validatedNotes(ctx context.Context, tx *sql.Tx, owner string, hits []Hit) ([]storage.Record, error) {
	result := make([]storage.Record, 0, len(hits))
	if len(hits) == 0 {
		return result, nil
	}
	ids := make([]string, 0, len(hits))
	for _, hit := range hits {
		ids = append(ids, hit.ID)
	}
	rows, err := tx.QueryContext(ctx, `SELECT id,revision,data,updated_at FROM notes
		WHERE owner=$1 AND id=ANY($2::text[]::uuid[]) AND data->>'state'='active'`, owner, ids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	records := make(map[string]storage.Record, len(hits))
	for rows.Next() {
		record := storage.Record{Kind: "notes"}
		if err := rows.Scan(&record.ID, &record.Revision, &record.Data, &record.UpdatedAt); err != nil {
			return nil, err
		}
		records[record.ID] = record
	}
	for _, hit := range hits {
		if record, ok := records[hit.ID]; ok && record.Revision == hit.Revision {
			result = append(result, record)
		}
	}
	return result, rows.Err()
}
