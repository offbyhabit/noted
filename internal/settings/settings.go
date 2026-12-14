package settings

import (
	"context"
	"database/sql"
	"encoding/json"
	"math"
	"noted/internal/storage"
	"slices"
)

type Data struct {
	Theme      string  `json:"theme"`
	Accent     string  `json:"accent"`
	Sidebar    string  `json:"sidebar"`
	Font       string  `json:"font"`
	FontSize   int     `json:"fontSize"`
	LineHeight float64 `json:"lineHeight"`
	Width      int     `json:"width"`
	Density    string  `json:"density"`
	Radius     int     `json:"radius"`
	Code       string  `json:"code"`
	Canvas     string  `json:"canvas"`
	Motion     string  `json:"motion"`
}

var Domain = storage.Domain{Table: "user_preferences", Normalize: normalize, BeforeDelete: func(context.Context, *sql.Tx, string, storage.Record) error { return storage.ErrInvalid }}

func normalize(raw json.RawMessage) (json.RawMessage, error) {
	var data Data
	if err := storage.Decode(raw, &data); err != nil {
		return nil, err
	}
	enums := [][]string{{data.Theme, "light", "dark", "system"}, {data.Accent, "fern", "ocean", "clay", "slate", "plum"}, {data.Sidebar, "tinted", "neutral", "accent"}, {data.Font, "sans", "serif", "mono"}, {data.Density, "comfortable", "compact"}, {data.Code, "forest", "graphite", "paper"}, {data.Canvas, "dots", "lines", "plain"}, {data.Motion, "system", "reduced", "full"}}
	for _, enum := range enums {
		if !slices.Contains(enum[1:], enum[0]) {
			return nil, storage.ErrInvalid
		}
	}
	if data.FontSize < 13 || data.FontSize > 25 || math.IsNaN(data.LineHeight) || data.LineHeight < 1.3 || data.LineHeight > 2.2 || data.Width < 480 || data.Width > 1080 || data.Radius < 0 || data.Radius > 24 {
		return nil, storage.ErrInvalid
	}
	return json.Marshal(data)
}
