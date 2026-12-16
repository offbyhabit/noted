package server

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/go-chi/chi/v5"

	"noted/internal/knowledge"
	"noted/internal/middleware"
	"noted/internal/search"
	"noted/internal/sessions"
	"noted/internal/shares"
	"noted/internal/storage"
)

func (s *Server) traverseGraph(w http.ResponseWriter, r *http.Request, identity sessions.Identity) {
	id := chi.URLParam(r, "id")
	query := r.URL.Query()
	start := query.Get("start")
	if !storage.ValidID(id) || !storage.ValidID(start) {
		middleware.Error(w, 422, "Choose a valid graph and starting node.")
		return
	}
	options := search.TraversalOptions{Direction: "outgoing", Strategy: "bfs", Depth: 3, MaxNodes: 100, MaxEdges: 600, Types: map[string]bool{}}
	if direction := query.Get("direction"); direction != "" {
		options.Direction = direction
	}
	if strategy := query.Get("strategy"); strategy != "" {
		options.Strategy = strategy
	}
	for _, item := range []struct {
		name   string
		target *int
	}{{"depth", &options.Depth}, {"maxNodes", &options.MaxNodes}, {"maxEdges", &options.MaxEdges}} {
		if value := query.Get(item.name); value != "" {
			n, err := strconv.Atoi(value)
			if err != nil {
				s.searchFailure(w, search.ErrQueryLimit)
				return
			}
			*item.target = n
		}
	}
	for _, kind := range query["type"] {
		if !knowledge.RelationshipType(kind) {
			middleware.Error(w, 422, "Choose a valid relationship type.")
			return
		}
		options.Types[kind] = true
	}
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	index, revision, err := knowledge.Index(ctx, s.store.DB.DB, identity.User.ID, id)
	if err != nil {
		s.fail(w, err)
		return
	}
	result, err := index.Traverse(ctx, start, options)
	if errors.Is(err, search.ErrGraphNode) {
		middleware.Error(w, 404, "The starting node was not found.")
		return
	}
	if err != nil {
		s.searchFailure(w, err)
		return
	}
	middleware.JSON(w, 200, struct {
		GraphRevision int64 `json:"graphRevision"`
		search.Traversal
	}{GraphRevision: revision, Traversal: result})
}

func (s *Server) sharedNotes(w http.ResponseWriter, r *http.Request, identity sessions.Identity) {
	ids, err := shares.ActiveNoteIDs(r.Context(), s.store.DB.DB, identity.User.ID)
	if err != nil {
		s.fail(w, err)
		return
	}
	middleware.JSON(w, 200, ids)
}
