package knowledge

import (
	"context"
	"database/sql"
	"encoding/json"
	"math"
	"strings"

	"noted/internal/storage"
)

const Kind = "knowledgegraphs"

const (
	MaxNodes         = 300
	MaxRelationships = 900
	MaxGraphBytes    = 512 << 10
)

type Node struct {
	ID           string            `json:"id"`
	Type         string            `json:"type"`
	Title        string            `json:"title"`
	Description  string            `json:"description"`
	Markdown     string            `json:"markdown"`
	Instructions string            `json:"instructions"`
	NoteIDs      []string          `json:"noteIds"`
	TagIDs       []string          `json:"tagIds"`
	Metadata     map[string]string `json:"metadata"`
	Group        string            `json:"group"`
	X            float64           `json:"x"`
	Y            float64           `json:"y"`
}

type Relationship struct {
	ID            string `json:"id"`
	Source        string `json:"source"`
	Target        string `json:"target"`
	Type          string `json:"type"`
	Label         string `json:"label"`
	Bidirectional bool   `json:"bidirectional"`
}

type Config struct {
	Layout  string `json:"layout"`
	Cluster bool   `json:"cluster"`
}

type Viewport struct {
	X    float64 `json:"x"`
	Y    float64 `json:"y"`
	Zoom float64 `json:"zoom"`
}

type Graph struct {
	Title         string         `json:"title"`
	Description   string         `json:"description"`
	Nodes         []Node         `json:"nodes"`
	Relationships []Relationship `json:"relationships"`
	Config        Config         `json:"config"`
	Viewport      Viewport       `json:"viewport"`
}

var Domain = storage.Domain{Table: "knowledge_graphs", Normalize: normalize, Validate: validate, AfterSave: save}

func NodeType(kind string) bool {
	switch kind {
	case "concept", "knowledge", "document", "definition", "reference", "instruction", "entity", "example", "custom":
		return true
	}
	return false
}

func RelationshipType(kind string) bool {
	switch kind {
	case "related", "depends", "contains", "explains", "references", "contradicts", "extends", "requires", "custom":
		return true
	}
	return false
}

func bounded(text string, length int) bool {
	return len(text) <= length && !strings.ContainsRune(text, 0)
}

func position(x, y float64) bool {
	return !math.IsNaN(x) && !math.IsNaN(y) && math.Abs(x) <= 1e6 && math.Abs(y) <= 1e6
}

func ids(ids []string) bool {
	if len(ids) > 32 {
		return false
	}
	seen := make(map[string]bool, len(ids))
	for _, id := range ids {
		if !storage.ValidID(id) || seen[id] {
			return false
		}
		seen[id] = true
	}
	return true
}

func normalize(raw json.RawMessage) (json.RawMessage, error) {
	var graph Graph
	if len(raw) > MaxGraphBytes || storage.Decode(raw, &graph) != nil {
		return nil, storage.ErrInvalid
	}
	graph.Title = strings.TrimSpace(graph.Title)
	if graph.Title == "" || !bounded(graph.Title, 240) || !bounded(graph.Description, 4000) ||
		len(graph.Nodes) > MaxNodes || len(graph.Relationships) > MaxRelationships {
		return nil, storage.ErrInvalid
	}
	if graph.Config.Layout != "horizontal" && graph.Config.Layout != "vertical" {
		return nil, storage.ErrInvalid
	}
	if !position(graph.Viewport.X, graph.Viewport.Y) || graph.Viewport.Zoom < .15 || graph.Viewport.Zoom > 4 {
		return nil, storage.ErrInvalid
	}
	if graph.Nodes == nil {
		graph.Nodes = []Node{}
	}
	if graph.Relationships == nil {
		graph.Relationships = []Relationship{}
	}
	known := make(map[string]bool, len(graph.Nodes))
	for i := range graph.Nodes {
		node := &graph.Nodes[i]
		node.Title, node.Group = strings.TrimSpace(node.Title), strings.TrimSpace(node.Group)
		if !storage.ValidID(node.ID) || known[node.ID] || !NodeType(node.Type) ||
			node.Title == "" || !bounded(node.Title, 200) || !bounded(node.Group, 80) ||
			!bounded(node.Description, 4000) || !bounded(node.Markdown, 64<<10) ||
			!bounded(node.Instructions, 8000) || !position(node.X, node.Y) ||
			!ids(node.NoteIDs) || !ids(node.TagIDs) || len(node.Metadata) > 24 {
			return nil, storage.ErrInvalid
		}
		for name, value := range node.Metadata {
			if strings.TrimSpace(name) == "" || !bounded(name, 80) || !bounded(value, 1000) {
				return nil, storage.ErrInvalid
			}
		}
		if node.NoteIDs == nil {
			node.NoteIDs = []string{}
		}
		if node.TagIDs == nil {
			node.TagIDs = []string{}
		}
		if node.Metadata == nil {
			node.Metadata = map[string]string{}
		}
		known[node.ID] = true
	}
	relationships := make(map[string]bool, len(graph.Relationships))
	for i := range graph.Relationships {
		edge := &graph.Relationships[i]
		edge.Label = strings.TrimSpace(edge.Label)
		if !storage.ValidID(edge.ID) || relationships[edge.ID] || edge.Source == edge.Target ||
			!known[edge.Source] || !known[edge.Target] || !RelationshipType(edge.Type) ||
			!bounded(edge.Label, 160) || edge.Type == "custom" && edge.Label == "" {
			return nil, storage.ErrInvalid
		}
		relationships[edge.ID] = true
	}
	encoded, err := json.Marshal(graph)
	if len(encoded) > MaxGraphBytes {
		return nil, storage.ErrInvalid
	}
	return encoded, err
}

func validate(ctx context.Context, tx *sql.Tx, owner, _ string, raw json.RawMessage) error {
	var valid bool
	err := tx.QueryRowContext(ctx, `WITH links AS (
		SELECT 'notes' AS kind, link::uuid AS id
		FROM jsonb_array_elements($2::jsonb->'nodes') n, jsonb_array_elements_text(n->'noteIds') link
		UNION
		SELECT 'tags', link::uuid
		FROM jsonb_array_elements($2::jsonb->'nodes') n, jsonb_array_elements_text(n->'tagIds') link
	)
	SELECT NOT EXISTS (
		SELECT 1 FROM links
		LEFT JOIN notes n ON links.kind='notes' AND n.owner=$1 AND n.id=links.id
		LEFT JOIN tags t ON links.kind='tags' AND t.owner=$1 AND t.id=links.id
		LEFT JOIN tombstones d ON d.owner=$1 AND d.kind=links.kind AND d.id=links.id::text
		WHERE n.id IS NULL AND t.id IS NULL AND d.id IS NULL
	)`, owner, string(raw)).Scan(&valid)
	if err == nil && !valid {
		return storage.ErrMissing
	}
	return err
}
