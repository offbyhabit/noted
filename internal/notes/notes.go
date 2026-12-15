package notes

import (
	"context"
	"database/sql"
	"encoding/json"
	"strings"

	"noted/internal/storage"
)

type Data struct {
	Title    string   `json:"title"`
	Body     string   `json:"body"`
	FolderID string   `json:"folderId"`
	TagIDs   []string `json:"tagIds"`
	Favorite bool     `json:"favorite"`
	State    string   `json:"state"`
}

var Domain = storage.Domain{Table: "notes", Normalize: normalize, Validate: validate, AfterSave: save}

func normalize(raw json.RawMessage) (json.RawMessage, error) {
	var note Data
	if err := storage.Decode(raw, &note); err != nil {
		return nil, err
	}
	note.Title = strings.TrimSpace(note.Title)
	if len(note.Title) > 300 || len(note.Body) > 1024*1024 || len(note.TagIDs) > 64 || strings.ContainsRune(note.Title, 0) || strings.ContainsRune(note.Body, 0) {
		return nil, storage.ErrInvalid
	}
	if note.Title == "" {
		note.Title = "Untitled note"
	}
	if note.State == "" {
		note.State = "active"
	}
	switch note.State {
	case "active", "archived", "trash":
	default:
		return nil, storage.ErrInvalid
	}
	if note.TagIDs == nil {
		note.TagIDs = []string{}
	}
	return json.Marshal(note)
}
func validate(ctx context.Context, tx *sql.Tx, owner, id string, raw json.RawMessage) error {
	var note Data
	if err := json.Unmarshal(raw, &note); err != nil {
		return err
	}
	if note.FolderID != "" {
		if err := storage.Exists(ctx, tx, "folders", owner, note.FolderID); err != nil {
			return err
		}
	}
	seen := map[string]bool{}
	for _, tag := range note.TagIDs {
		if seen[tag] {
			return storage.ErrInvalid
		}
		seen[tag] = true
		if err := storage.Exists(ctx, tx, "tags", owner, tag); err != nil {
			return err
		}
	}
	return nil
}
func save(ctx context.Context, tx *sql.Tx, owner string, note storage.Record) error {
	if _, err := tx.ExecContext(ctx, "INSERT INTO note_revisions(owner,id,revision,data,updated_at) VALUES($1,$2,$3,$4,$5)", owner, note.ID, note.Revision, string(note.Data), note.UpdatedAt); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, "DELETE FROM note_tags WHERE owner=$1 AND note=$2", owner, note.ID); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, "INSERT INTO note_tags(owner,note,tag) SELECT $1,$2,value::uuid FROM jsonb_array_elements_text($3::jsonb->'tagIds')", owner, note.ID, string(note.Data))
	return err
}
func Revisions(ctx context.Context, db *sql.DB, owner, id string, before int64, limit int) ([]storage.Record, error) {
	if err := storage.Exists(ctx, db, "notes", owner, id); err != nil {
		return nil, err
	}
	rows, err := db.QueryContext(ctx, "SELECT revision,data,updated_at FROM note_revisions WHERE owner=$1 AND id=$2 AND ($3::bigint=0 OR revision<$3) ORDER BY revision DESC LIMIT $4", owner, id, before, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []storage.Record{}
	for rows.Next() {
		record := storage.Record{Kind: "notes", ID: id}
		if err = rows.Scan(&record.Revision, &record.Data, &record.UpdatedAt); err != nil {
			return nil, err
		}
		result = append(result, record)
	}
	return result, rows.Err()
}
