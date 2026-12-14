package search

import (
	"context"
	"database/sql"
	"noted/internal/storage"
	"strings"
	"unicode"
)

func Notes(ctx context.Context, db *sql.DB, owner, query string, limit, offset int) ([]storage.Record, error) {
	tokens := strings.FieldsFunc(query, func(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsNumber(r) && !unicode.IsMark(r) })
	if len(tokens) == 0 {
		return []storage.Record{}, nil
	}
	if len(tokens) > 20 {
		tokens = tokens[:20]
	}
	for i, token := range tokens {
		tokens[i] = "\"" + token + "\"*"
	}
	rows, err := db.QueryContext(ctx, `SELECT n.id,n.revision,CAST(n.data AS BLOB),n.updated_at FROM notes_fts JOIN notes n ON n.owner=notes_fts.owner AND n.id=notes_fts.id WHERE notes_fts MATCH ? AND notes_fts.owner=? ORDER BY rank,n.id LIMIT ? OFFSET ?`, strings.Join(tokens, " AND "), owner, limit, offset)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	records := []storage.Record{}
	for rows.Next() {
		r := storage.Record{Kind: "notes"}
		if err = rows.Scan(&r.ID, &r.Revision, &r.Data, &r.UpdatedAt); err != nil {
			return nil, err
		}
		records = append(records, r)
	}
	return records, rows.Err()
}
