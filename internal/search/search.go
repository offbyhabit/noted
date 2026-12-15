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
		tokens[i] = token + ":*"
	}
	rows, err := db.QueryContext(ctx, `SELECT id,revision,data,updated_at FROM notes
		WHERE owner=$1 AND data->>'state'='active' AND search_document @@ to_tsquery('simple',$2)
		ORDER BY ts_rank(search_document,to_tsquery('simple',$2)) DESC,id LIMIT $3 OFFSET $4`, owner, strings.Join(tokens, " & "), limit, offset)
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
