package mindmaps

import (
	"context"
	"database/sql"
	"encoding/json"
	"math"
	"noted/internal/storage"
	"strings"
)

type Node struct {
	ID     string  `json:"id"`
	Label  string  `json:"label"`
	Color  string  `json:"color"`
	NoteID string  `json:"noteId"`
	X      float64 `json:"x"`
	Y      float64 `json:"y"`
}
type Edge struct {
	ID     string `json:"id"`
	Source string `json:"source"`
	Target string `json:"target"`
}
type Data struct {
	Title string `json:"title"`
	Nodes []Node `json:"nodes"`
	Edges []Edge `json:"edges"`
}

var Domain = storage.Domain{Table: "mind_maps", Normalize: normalize, Validate: validate, AfterSave: save}

func normalize(raw json.RawMessage) (json.RawMessage, error) {
	var data Data
	if err := storage.Decode(raw, &data); err != nil {
		return nil, err
	}
	data.Title = strings.TrimSpace(data.Title)
	if data.Title == "" {
		data.Title = "Untitled mind map"
	}
	if len(data.Title) > 300 || len(data.Nodes) > 300 || len(data.Edges) > 900 {
		return nil, storage.ErrInvalid
	}
	present := map[string]bool{}
	for _, node := range data.Nodes {
		if !storage.ValidID(node.ID) || present[node.ID] || len(node.Label) > 150 || math.Abs(node.X) > 1000000 || math.Abs(node.Y) > 1000000 {
			return nil, storage.ErrInvalid
		}
		switch node.Color {
		case "mint", "blue", "sand", "rose", "slate":
		default:
			return nil, storage.ErrInvalid
		}
		present[node.ID] = true
	}
	edges := map[string]bool{}
	for _, edge := range data.Edges {
		if !storage.ValidID(edge.ID) || edges[edge.ID] || edge.Source == edge.Target || !present[edge.Source] || !present[edge.Target] {
			return nil, storage.ErrInvalid
		}
		edges[edge.ID] = true
	}
	if data.Nodes == nil {
		data.Nodes = []Node{}
	}
	if data.Edges == nil {
		data.Edges = []Edge{}
	}
	return json.Marshal(data)
}
func validate(ctx context.Context, tx *sql.Tx, owner, id string, raw json.RawMessage) error {
	var data Data
	if err := json.Unmarshal(raw, &data); err != nil {
		return err
	}
	for _, node := range data.Nodes {
		if node.NoteID == "" {
			continue
		}
		if err := storage.Exists(ctx, tx, "notes", owner, node.NoteID); err != nil {
			var wasOwned bool
			if checkErr := tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM tombstones WHERE owner=? AND kind='notes' AND id=?)", owner, node.NoteID).Scan(&wasOwned); checkErr != nil {
				return checkErr
			}
			if !wasOwned || err != storage.ErrMissing {
				return err
			}
		}
	}
	return nil
}
func save(ctx context.Context, tx *sql.Tx, owner string, r storage.Record) error {
	if _, err := tx.ExecContext(ctx, "DELETE FROM mind_map_nodes WHERE owner=? AND map=?", owner, r.ID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, "INSERT INTO mind_map_nodes SELECT ?,?,json_extract(value,'$.id'),value FROM json_each(?,'$.nodes')", owner, r.ID, string(r.Data)); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, "INSERT INTO mind_map_edges SELECT ?,?,json_extract(value,'$.id'),json_extract(value,'$.source'),json_extract(value,'$.target') FROM json_each(?,'$.edges')", owner, r.ID, string(r.Data))
	return err
}
