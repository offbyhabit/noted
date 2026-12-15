package folders

import (
	"context"
	"database/sql"
	"encoding/json"
	"noted/internal/storage"
	"strings"
)

type Data struct {
	Name     string `json:"name"`
	ParentID string `json:"parentId"`
}

var Domain = storage.Domain{Table: "folders", Normalize: normalize, Validate: validate, BeforeDelete: beforeDelete}

func normalize(raw json.RawMessage) (json.RawMessage, error) {
	var data Data
	if err := storage.Decode(raw, &data); err != nil {
		return nil, err
	}
	data.Name = strings.TrimSpace(data.Name)
	if data.Name == "" || len(data.Name) > 120 {
		return nil, storage.ErrInvalid
	}
	return json.Marshal(data)
}
func validate(ctx context.Context, tx *sql.Tx, owner, id string, raw json.RawMessage) error {
	var data Data
	if err := json.Unmarshal(raw, &data); err != nil {
		return err
	}
	for parent, depth := data.ParentID, 0; parent != ""; depth++ {
		if parent == id || depth >= 24 {
			return storage.ErrInvalid
		}
		if !storage.ValidID(parent) {
			return storage.ErrMissing
		}
		err := tx.QueryRowContext(ctx, "SELECT coalesce(parent_id::text,'') FROM folders WHERE owner=$1 AND id=$2", owner, parent).Scan(&parent)
		if err == sql.ErrNoRows {
			return storage.ErrMissing
		}
		if err != nil {
			return err
		}
	}
	return nil
}
func beforeDelete(ctx context.Context, tx *sql.Tx, owner string, r storage.Record) error {
	var used bool
	err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM notes WHERE owner=$1 AND folder_id=$2)
		OR EXISTS(SELECT 1 FROM folders WHERE owner=$1 AND parent_id=$2)`, owner, r.ID).Scan(&used)
	if err == nil && used {
		return storage.ErrInvalid
	}
	return err
}
