package search

import (
	"context"
	"database/sql"
	"errors"
	"slices"
	"sync"
	"time"

	"noted/internal/storage"
)

var ErrBusy = errors.New("search account capacity is busy")

const maxCachedQueries = 64

type Config struct {
	MemoryBytes      int64
	ResidentAccounts int
}

type Engine struct {
	db       *sql.DB
	config   Config
	mu       sync.Mutex
	accounts map[string]*accountIndex
}

type accountIndex struct {
	// Users and lastUsed are guarded by Engine.mu. All other fields are guarded
	// by the gate, including during the repeatable-read transaction.
	users       int
	lastUsed    time.Time
	gate        chan struct{}
	index       *Lexical
	cursor      int64
	limitedAt   int64
	generation  uint64
	cache       map[cacheKey][]Hit
	diagnostics Diagnostics
}

type cacheKey struct {
	query, folder, tag string
	favorite           int8
	limit, offset      int
	generation         uint64
}

type Diagnostics struct {
	LexicalStats
	Status             string  `json:"status"`
	GraphNodes         int     `json:"graphNodes"`
	Vectors            int     `json:"vectors"`
	MemoryLimitBytes   int64   `json:"memoryLimitBytes"`
	QueryLatencyMS     float64 `json:"queryLatencyMs"`
	CacheHitRate       float64 `json:"cacheHitRate"`
	Queries            uint64  `json:"queries"`
	CacheHits          uint64  `json:"cacheHits"`
	DocumentsPerSecond float64 `json:"documentsPerSecond"`
	PendingChanges     int64   `json:"pendingChanges"`
	RefreshFailures    uint64  `json:"refreshFailures"`
}

func New(db *sql.DB, config Config) *Engine {
	if config.MemoryBytes <= 0 {
		config.MemoryBytes = 128 << 20
	}
	if config.ResidentAccounts <= 0 {
		config.ResidentAccounts = 4
	}
	return &Engine{db: db, config: config, accounts: make(map[string]*accountIndex)}
}

func (e *Engine) acquire(ctx context.Context, owner string, create bool) (*accountIndex, error) {
	e.mu.Lock()
	index := e.accounts[owner]
	if index == nil && !create {
		e.mu.Unlock()
		return nil, nil
	}
	if index == nil {
		if len(e.accounts) == e.config.ResidentAccounts {
			var victim string
			var oldest time.Time
			for id, candidate := range e.accounts {
				if candidate.users == 0 && (victim == "" || candidate.lastUsed.Before(oldest)) {
					victim, oldest = id, candidate.lastUsed
				}
			}
			if victim == "" {
				e.mu.Unlock()
				return nil, ErrBusy
			}
			delete(e.accounts, victim)
		}
		index = &accountIndex{gate: make(chan struct{}, 1), cache: make(map[cacheKey][]Hit),
			diagnostics: Diagnostics{Status: "cold", MemoryLimitBytes: e.config.MemoryBytes / int64(e.config.ResidentAccounts)}}
		e.accounts[owner] = index
	}
	index.users++
	if create {
		index.lastUsed = time.Now()
	}
	e.mu.Unlock()
	select {
	case index.gate <- struct{}{}:
		return index, nil
	case <-ctx.Done():
		e.releaseUser(index)
		return nil, ctx.Err()
	}
}

func (e *Engine) releaseUser(index *accountIndex) {
	e.mu.Lock()
	index.users--
	e.mu.Unlock()
}

func (e *Engine) release(index *accountIndex) {
	<-index.gate
	e.releaseUser(index)
}

func (e *Engine) read(ctx context.Context) (*sql.Tx, error) {
	return e.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
}

func (e *Engine) Notes(ctx context.Context, owner, query string, filter Filter, limit, offset int) ([]storage.Record, error) {
	if filter.Allow != nil || filter.MatchAny {
		return nil, ErrQueryLimit
	}
	if len(query) > 400 || limit < 1 || limit > maxSearchLimit || offset < 0 || offset > maxSearchOffset {
		return nil, ErrQueryLimit
	}
	if len(queryTerms(query)) == 0 {
		return []storage.Record{}, nil
	}
	start := time.Now()
	index, err := e.acquire(ctx, owner, true)
	if err != nil {
		return nil, err
	}
	defer e.release(index)
	tx, err := e.read(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if err = index.refresh(ctx, tx, owner); err != nil {
		return nil, err
	}
	key := cacheKey{query: identifier(query), folder: filter.Folder, tag: filter.Tag, limit: limit, offset: offset, generation: index.generation}
	if filter.Favorite != nil {
		key.favorite = -1
		if *filter.Favorite {
			key.favorite = 1
		}
	}
	hits, cached := index.cache[key]
	if !cached {
		hits, err = index.index.Search(ctx, key.query, filter, limit, offset)
		if err != nil {
			return nil, err
		}
		if len(index.cache) == maxCachedQueries {
			clear(index.cache)
		}
		// The ranked slice may reference a much larger set of matches.
		index.cache[key] = slices.Clone(hits)
	}
	result, err := validatedNotes(ctx, tx, owner, hits)
	if err != nil {
		return nil, err
	}
	index.diagnostics.QueryLatencyMS = milliseconds(time.Since(start))
	index.diagnostics.Queries++
	if cached {
		index.diagnostics.CacheHits++
	}
	index.diagnostics.CacheHitRate = float64(index.diagnostics.CacheHits) / float64(index.diagnostics.Queries)
	return result, nil
}

// Candidates returns account-scoped ranks and revisions. Retrieval validates
// each selected revision against its final PostgreSQL read snapshot.
func (e *Engine) Candidates(ctx context.Context, owner, query string, filter Filter, limit int) ([]Hit, error) {
	if len(query) > 400 || limit < 1 || limit > maxSearchLimit {
		return nil, ErrQueryLimit
	}
	index, err := e.acquire(ctx, owner, true)
	if err != nil {
		return nil, err
	}
	defer e.release(index)
	tx, err := e.read(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if err := index.refresh(ctx, tx, owner); err != nil {
		return nil, err
	}
	return index.index.Search(ctx, query, filter, limit, 0)
}

func (e *Engine) Diagnostics(ctx context.Context, owner string) (Diagnostics, error) {
	index, err := e.acquire(ctx, owner, true)
	if err != nil {
		return Diagnostics{}, err
	}
	defer e.release(index)
	tx, err := e.read(ctx)
	if err != nil {
		return Diagnostics{}, err
	}
	defer tx.Rollback()
	if err = index.refresh(ctx, tx, owner); err != nil && !errors.Is(err, ErrMemoryLimit) {
		return Diagnostics{}, err
	}
	status := index.diagnostics
	if index.index != nil {
		status.LexicalStats = index.index.Stats()
	}
	err = tx.QueryRowContext(ctx, `SELECT count(*) FROM change_log
		WHERE owner=$1 AND sequence>$2 AND record->>'kind' IN ('notes','tags')`, owner, index.cursor).Scan(&status.PendingChanges)
	return status, err
}

func milliseconds(d time.Duration) float64 {
	return float64(d) / float64(time.Millisecond)
}

// Run reconstructs a bounded set of accounts and keeps resident indexes warm.
// Other accounts reconstruct on first query. The database retains the cursor
// history across idle eviction and application restarts.
func (e *Engine) Run(ctx context.Context) {
	e.warm(ctx)
	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			e.mu.Lock()
			owners := make([]string, 0, len(e.accounts))
			for owner := range e.accounts {
				owners = append(owners, owner)
			}
			e.mu.Unlock()
			for _, owner := range owners {
				if ctx.Err() != nil {
					return
				}
				e.refresh(ctx, owner, false)
			}
		}
	}
}

func (e *Engine) warm(ctx context.Context) {
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	rows, err := e.db.QueryContext(ctx, `SELECT owner FROM sync_counters ORDER BY owner LIMIT $1`, e.config.ResidentAccounts)
	if err != nil {
		return
	}
	var owners []string
	for rows.Next() {
		var owner string
		if rows.Scan(&owner) == nil {
			owners = append(owners, owner)
		}
	}
	rows.Close()
	for _, owner := range owners {
		if ctx.Err() != nil {
			return
		}
		e.refresh(ctx, owner, true)
	}
}

func (e *Engine) refresh(ctx context.Context, owner string, create bool) {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	index, err := e.acquire(ctx, owner, create)
	if err != nil || index == nil {
		return
	}
	defer e.release(index)
	tx, err := e.read(ctx)
	if err != nil {
		return
	}
	defer tx.Rollback()
	_ = index.refresh(ctx, tx, owner)
}
