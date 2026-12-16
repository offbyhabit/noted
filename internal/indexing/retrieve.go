package indexing

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"

	"noted/internal/search"
)

var ErrNoEmbeddings = errors.New("no active embeddings are available")

type SemanticSource struct {
	Kind, Graph, ID, Folder string
	Tags                    []string
}

type SemanticMatch struct {
	SemanticSource
	Chunk, Markdown string
	Headings        []string
	Revision        int64
	Start, End      int
	Similarity      float32
}

// Semantic embeds the query with the active generation's provider and ranks
// only scoped chunks. Callers validate source ownership and revision again
// before constructing context from the returned text.
func (s *Service) Semantic(ctx context.Context, owner, query string, limit int, allow func(SemanticSource) bool) ([]SemanticMatch, error) {
	profile, err := readProfile(ctx, s.db, owner)
	if errors.Is(err, ErrNoProfile) || err == nil && (!profile.Active || profile.Dimensions == 0 || s.embedder == nil) {
		return nil, ErrNoEmbeddings
	}
	if err != nil {
		return nil, err
	}
	settings, err := selectedProvider(ctx, s.db, owner, profile.Provider)
	if err != nil {
		return nil, err
	}
	if settings.EmbeddingModel != profile.Model {
		return nil, ErrStaleJob
	}
	index, current, err := s.loadIndex(ctx, owner)
	if err != nil {
		return nil, err
	}
	if index == nil || current.generation != profile.generation {
		return nil, ErrStaleJob
	}
	if count, _ := index.Stats(); count == 0 {
		return nil, ErrNoEmbeddings
	}
	vectors, err := s.embedder.EmbedFor(ctx, owner, profile.Provider, settings, []string{query})
	if err != nil {
		return nil, err
	}
	if len(vectors) != 1 || len(vectors[0]) != current.Dimensions {
		return nil, ErrEmbedding
	}
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	verified, err := readProfile(ctx, tx, owner)
	if err != nil {
		return nil, err
	}
	if !verified.Active || verified.generation != current.generation || verified.version != current.version {
		return nil, ErrStaleJob
	}
	args := []any{owner, verified.generation, verified.Provider, verified.Model, verified.Dimensions}
	permitted, err := permittedChunks(ctx, tx, args, allow)
	if err != nil {
		return nil, err
	}
	hits, err := index.NearestFiltered(ctx, vectors[0], limit, func(id string) bool { return permitted[id] })
	if err != nil {
		return nil, err
	}
	return readMatches(ctx, tx, args, hits)
}

func readMatches(ctx context.Context, tx *sql.Tx, args []any, hits []search.VectorHit) ([]SemanticMatch, error) {
	results := make([]SemanticMatch, 0, len(hits))
	if len(hits) == 0 {
		return results, nil
	}
	ids := make([]string, 0, len(hits))
	for _, hit := range hits {
		ids = append(ids, hit.ID)
	}
	rows, err := tx.QueryContext(ctx, `SELECT e.chunk,c.metadata,c.markdown,c.headings,c.source_revision,c.byte_start,c.byte_end `+
		activeVectors+` AND e.chunk=ANY($6::uuid[])`, append(args, ids)...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	matches := make(map[string]SemanticMatch, len(hits))
	for rows.Next() {
		var match SemanticMatch
		var metadata, headings []byte
		if err := rows.Scan(&match.Chunk, &metadata, &match.Markdown, &headings, &match.Revision, &match.Start, &match.End); err != nil {
			return nil, err
		}
		match.SemanticSource, err = decodeSource(metadata)
		if err != nil {
			return nil, err
		}
		if err := json.Unmarshal(headings, &match.Headings); err != nil {
			return nil, err
		}
		matches[match.Chunk] = match
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for _, hit := range hits {
		match, present := matches[hit.ID]
		if !present {
			return nil, ErrStaleJob
		}
		match.Similarity = hit.Similarity
		results = append(results, match)
	}
	return results, nil
}

func permittedChunks(ctx context.Context, tx *sql.Tx, args []any, allow func(SemanticSource) bool) (map[string]bool, error) {
	rows, err := tx.QueryContext(ctx, "SELECT e.chunk,c.metadata "+activeVectors, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	permitted := make(map[string]bool)
	for rows.Next() {
		var id string
		var metadata []byte
		if err := rows.Scan(&id, &metadata); err != nil {
			return nil, err
		}
		src, err := decodeSource(metadata)
		if err != nil {
			return nil, err
		}
		if allow(src) {
			permitted[id] = true
		}
	}
	return permitted, rows.Err()
}

func decodeSource(metadata []byte) (SemanticSource, error) {
	var document source
	err := json.Unmarshal(metadata, &document)
	return SemanticSource{Kind: document.Kind, Graph: document.Graph, ID: document.ID, Folder: document.FolderID, Tags: document.TagIDs}, err
}
