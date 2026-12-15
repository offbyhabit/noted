package tags

import (
	"context"
	"database/sql"
	"encoding/json"
	"noted/internal/storage"
	"strings"
)

type Data struct {
	Name string `json:"name"`
}

var Domain = storage.Domain{Table: "tags", Normalize: normalize, BeforeDelete: beforeDelete}

func normalize(raw json.RawMessage) (json.RawMessage, error) {
	var data Data
	if err := storage.Decode(raw, &data); err != nil {
		return nil, err
	}
	data.Name = strings.TrimSpace(data.Name)
	if data.Name == "" || len(data.Name) > 80 {
		return nil, storage.ErrInvalid
	}
	return json.Marshal(data)
}
func beforeDelete(ctx context.Context, tx *sql.Tx, owner string, r storage.Record) error {
	var used bool
	err := tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM note_tags WHERE owner=$1 AND tag=$2)", owner, r.ID).Scan(&used)
	if err == nil && used {
		return storage.ErrInvalid
	}
	return err
}
