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

var Domain = storage.Domain{Table: "notes", Normalize: normalize, Validate: validate, AfterSave: save, BeforeDelete: forget}

func normalize(raw json.RawMessage) (json.RawMessage, error) {
	var note Data
	if err := storage.Decode(raw, &note); err != nil {
		return nil, err
	}
	note.Title = strings.TrimSpace(note.Title)
	if len(note.Title) > 300 || len(note.Body) > 1024*1024 || len(note.TagIDs) > 64 {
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
	if _, err := tx.ExecContext(ctx, "INSERT INTO note_revisions VALUES(?,?,?,?,?)", owner, note.ID, note.Revision, string(note.Data), note.UpdatedAt); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, "DELETE FROM note_tags WHERE owner=? AND note=?", owner, note.ID); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, "INSERT INTO note_tags SELECT ?,?,value FROM json_each(?,'$.tagIds')", owner, note.ID, string(note.Data))
	return err
}
func forget(ctx context.Context, tx *sql.Tx, owner string, note storage.Record) error {
	_, err := tx.ExecContext(ctx, "DELETE FROM note_revisions WHERE owner=? AND id=?", owner, note.ID)
	return err
}
func Revisions(ctx context.Context, db *sql.DB, owner, id string, before int64, limit int) ([]storage.Record, error) {
	if err := storage.Exists(ctx, db, "notes", owner, id); err != nil {
		return nil, err
	}
	rows, err := db.QueryContext(ctx, "SELECT revision,CAST(data AS BLOB),updated_at FROM note_revisions WHERE owner=? AND id=? AND (?=0 OR revision<?) ORDER BY revision DESC LIMIT ?", owner, id, before, before, limit)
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
