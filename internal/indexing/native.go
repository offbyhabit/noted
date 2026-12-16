package indexing

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"noted/internal/search"
)

const indexSlots = 4

const activeVectors = `FROM knowledge_embeddings e
	JOIN knowledge_chunks c ON c.owner=e.owner AND c.id=e.chunk
	JOIN embedding_jobs j ON j.owner=c.owner AND j.id=c.job AND j.epoch=c.epoch AND j.revision=c.source_revision
	WHERE e.owner=$1 AND e.generation=$2 AND e.provider=$3 AND e.model=$4 AND e.dimensions=$5
	AND j.state='done'`

func (s *Service) loadIndex(ctx context.Context, owner string) (*search.ExactVectors, Profile, error) {
	s.indexMu.Lock()
	defer s.indexMu.Unlock()

	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	if err != nil {
		return nil, Profile{}, err
	}
	defer tx.Rollback()
	profile, err := readProfile(ctx, tx, owner)
	if err != nil || !profile.Active || profile.Dimensions == 0 {
		delete(s.indexes, owner)
		return nil, profile, err
	}
	if entry := s.indexes[owner]; entry != nil && entry.generation == profile.generation && entry.version == profile.version {
		entry.touched = time.Now().UnixNano()
		return entry.vectors, profile, nil
	}
	delete(s.indexes, owner)
	if len(s.indexes) == indexSlots {
		var victim string
		var oldest int64
		for account, entry := range s.indexes {
			if victim == "" || entry.touched < oldest {
				victim, oldest = account, entry.touched
			}
		}
		delete(s.indexes, victim)
	}
	index, err := search.NewExactVectors(profile.Dimensions, s.memory/indexSlots)
	if err != nil {
		return nil, profile, err
	}
	rows, err := tx.QueryContext(ctx, "SELECT e.chunk,e.encoding,e.vector "+activeVectors+" ORDER BY e.chunk",
		owner, profile.generation, profile.Provider, profile.Model, profile.Dimensions)
	if err != nil {
		return nil, profile, err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var version int
		var data []byte
		if err := rows.Scan(&id, &version, &data); err != nil {
			return nil, profile, err
		}
		vector, err := DecodeVector(data, profile.Dimensions, version)
		if err != nil {
			return nil, profile, err
		}
		if err := index.Put(id, vector); err != nil {
			return nil, profile, err
		}
	}
	if err := rows.Err(); err != nil {
		return nil, profile, err
	}
	s.indexes[owner] = &resident{generation: profile.generation, version: profile.version, vectors: index, touched: time.Now().UnixNano()}
	return index, profile, nil
}

// Nearest returns chunk IDs from the account's active embedding generation.
// The database is checked again after ranking to reject concurrently
// invalidated data before it can be returned to retrieval.
func (s *Service) Nearest(ctx context.Context, owner string, query []float32, k int) ([]search.VectorHit, error) {
	index, profile, err := s.loadIndex(ctx, owner)
	if err != nil {
		return nil, err
	}
	if index == nil {
		return []search.VectorHit{}, nil
	}
	hits, err := index.Nearest(ctx, query, k)
	if err != nil || len(hits) == 0 {
		return hits, err
	}
	current, err := readProfile(ctx, s.db, owner)
	if err != nil {
		return nil, err
	}
	if !current.Active || current.generation != profile.generation || current.version != profile.version {
		return nil, ErrStaleJob
	}
	return hits, nil
}

func (s *Service) Progress(ctx context.Context, owner string) (Progress, error) {
	result := Progress{Jobs: map[string]int{"queued": 0, "running": 0, "done": 0, "failed": 0, "cancelled": 0},
		Limit: s.memory / indexSlots, Index: "unconfigured"}
	index, profile, err := s.loadIndex(ctx, owner)
	switch {
	case errors.Is(err, ErrNoProfile):
		return result, nil
	case errors.Is(err, search.ErrMemoryLimit):
		result.Index = "limited"
	case errors.Is(err, ErrEmbedding):
		result.Index = "error"
	case err != nil:
		return Progress{}, err
	case !profile.Active:
		result.Index = "paused"
	case index == nil:
		result.Index = "building"
	default:
		result.Index = "ready"
		result.Vectors, result.Memory = index.Stats()
	}
	result.Profile = &profile
	rows, err := s.db.QueryContext(ctx, "SELECT state,count(*) FROM embedding_jobs WHERE owner=$1 AND generation=$2 GROUP BY state",
		owner, profile.generation)
	if err != nil {
		return Progress{}, err
	}
	for rows.Next() {
		var state string
		var count int
		if err := rows.Scan(&state, &count); err != nil {
			rows.Close()
			return Progress{}, err
		}
		result.Jobs[state] = count
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return Progress{}, err
	}
	rows.Close()
	err = s.db.QueryRowContext(ctx, `SELECT failure FROM embedding_jobs WHERE owner=$1 AND generation=$2 AND failure<>''
		ORDER BY updated_at DESC,id LIMIT 1`, owner, profile.generation).Scan(&result.Failure)
	if errors.Is(err, sql.ErrNoRows) {
		err = nil
	}
	return result, err
}
