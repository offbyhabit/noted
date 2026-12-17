package retrieval

import (
	"context"
	"database/sql"
	"errors"
	"slices"
	"time"

	"noted/internal/indexing"
	"noted/internal/localai"
	"noted/internal/search"
)

type semanticRanker interface {
	Semantic(context.Context, string, string, int, func(indexing.SemanticSource) bool) ([]indexing.SemanticMatch, error)
}

type Service struct {
	db           *sql.DB
	lexical      *search.Engine
	semantic     semanticRanker
	enableGraphs bool
	slots        chan struct{}
}

func New(db *sql.DB, lexical *search.Engine, embeddings *indexing.Service, enableGraphs bool) *Service {
	s := &Service{db: db, lexical: lexical, enableGraphs: enableGraphs, slots: make(chan struct{}, 3)}
	if embeddings != nil {
		s.semantic = embeddings
	}
	return s
}

func (s *Service) snapshot(ctx context.Context) (*sql.Tx, error) {
	return s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
}

// Retrieve uses only the authenticated account supplied by the caller. It holds
// no database transaction open while querying a local inference provider.
func (s *Service) Retrieve(ctx context.Context, owner string, input Request) (Result, error) {
	return s.retrieve(ctx, owner, input, nil)
}

func (s *Service) RetrieveScoped(ctx context.Context, owner string, input Request, grant Scope) (Result, error) {
	return s.retrieve(ctx, owner, input, &grant)
}

func (s *Service) resolveScope(ctx context.Context, tx *sql.Tx, owner string, request Scope, grant *Scope) (workspace, error) {
	if grant == nil {
		return readScope(ctx, tx, owner, request, s.enableGraphs)
	}
	return readGrantedScope(ctx, tx, owner, request, *grant, s.enableGraphs)
}

func (s *Service) retrieve(ctx context.Context, owner string, input Request, grant *Scope) (Result, error) {
	start := time.Now()
	request, err := input.normalize()
	if err != nil {
		return Result{}, err
	}
	select {
	case s.slots <- struct{}{}:
		defer func() { <-s.slots }()
	default:
		return Result{}, ErrBusy
	}
	ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	initial, err := s.snapshot(ctx)
	if err != nil {
		return Result{}, err
	}
	before, err := s.resolveScope(ctx, initial, owner, request.Scope, grant)
	initial.Rollback()
	if err != nil {
		return Result{}, err
	}
	cfg := request.Config
	diagnostic := Diagnostics{Mode: cfg.Mode, ContextBudget: cfg.ContextTokens}
	semantic := s.semanticRanks(ctx, owner, request, before, &diagnostic)
	if cfg.Mode == "hybrid" && diagnostic.Semantic != "ready" {
		diagnostic.Mode = "lexical"
	}
	if err := ctx.Err(); err != nil {
		return Result{}, err
	}
	var noteHits []search.Hit
	if cfg.Mode != "semantic" {
		noteHits, err = s.lexical.Candidates(ctx, owner, request.Query,
			search.Filter{Tag: before.tag, Allow: before.allowNote, MatchAny: true}, cfg.MaxLexical)
		if err != nil {
			return Result{}, err
		}
	}
	tx, err := s.snapshot(ctx)
	if err != nil {
		return Result{}, err
	}
	defer tx.Rollback()
	w, err := s.resolveScope(ctx, tx, owner, request.Scope, grant)
	if err != nil {
		return Result{}, err
	}
	diagnostic.Graphs, diagnostic.GraphScopeLimited = w.graphs, w.limited
	graphs, err := readGraphs(ctx, tx, owner, w)
	if err != nil {
		return Result{}, err
	}
	lexical := make([]ranked, 0, len(noteHits))
	for _, hit := range noteHits {
		lexical = append(lexical, ranked{Ref: Ref{Kind: "note", ID: hit.ID}, Revision: hit.Revision, Score: hit.Score, Exact: hit.Exact})
	}
	if cfg.Mode != "semantic" && len(graphs) > 0 {
		hits, err := graphLexical(ctx, w, graphs, request.Query, cfg.MaxLexical)
		if err != nil {
			return Result{}, err
		}
		lexical = append(lexical, hits...)
	}
	slices.SortFunc(lexical, compareRanked)
	notes, err := readNoteRefs(ctx, tx, owner, w, noteCandidates(lexical, semantic))
	if err != nil {
		return Result{}, err
	}
	ranks := fuse(cfg, &diagnostic, lexical, semantic, notes, graphs)
	unknownNotes, err := expand(ctx, cfg, &diagnostic, ranks, graphs)
	if err != nil {
		return Result{}, err
	}
	linked, err := readNoteRefs(ctx, tx, owner, w, unknownNotes)
	if err != nil {
		return Result{}, err
	}
	for id, note := range linked {
		notes[id] = note
	}
	result, err := buildContext(ctx, tx, owner, request, ranks, notes, graphs, diagnostic)
	result.Diagnostics.DurationMS = float64(time.Since(start)) / float64(time.Millisecond)
	return result, err
}

func (s *Service) semanticRanks(ctx context.Context, owner string, request Request, w workspace, diagnostic *Diagnostics) []indexing.SemanticMatch {
	diagnostic.Semantic = "disabled"
	if request.Config.Mode == "lexical" {
		return nil
	}
	diagnostic.Semantic = "unconfigured"
	if s.semantic == nil {
		return nil
	}
	deadline, cancel := context.WithTimeout(ctx, 6*time.Second)
	defer cancel()
	start := time.Now()
	matches, err := s.semantic.Semantic(deadline, owner, request.Query, request.Config.MaxSemantic, func(source indexing.SemanticSource) bool {
		if !w.allowsTag(source.Tags) {
			return false
		}
		if source.Kind == "node" {
			return slices.Contains(w.graphs, source.Graph)
		}
		return source.Kind == "note" && w.allowNote(source.ID, source.Folder)
	})
	diagnostic.SemanticMS = float64(time.Since(start)) / float64(time.Millisecond)
	switch {
	case err == nil:
		diagnostic.Semantic = "ready"
	case errors.Is(err, indexing.ErrNoEmbeddings):
		return nil
	case errors.Is(err, indexing.ErrStaleJob):
		diagnostic.Semantic = "refreshing"
		return nil
	case errors.Is(err, search.ErrMemoryLimit):
		diagnostic.Semantic = "memory_limit"
		return nil
	case errors.Is(err, localai.ErrBusy):
		diagnostic.Semantic = "busy"
		return nil
	default:
		diagnostic.Semantic = "unavailable"
		return nil
	}
	return matches
}
