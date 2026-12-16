package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/go-chi/chi/v5"
	"noted/internal/knowledge"
	"noted/internal/middleware"
	"noted/internal/notes"
	"noted/internal/postgresdb"
	"noted/internal/search"
	"noted/internal/sessions"
	"noted/internal/storage"
	syncengine "noted/internal/sync"
)

func limit(r *http.Request) int {
	n, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if n < 1 {
		return 25
	}
	return min(n, 100)
}
func (s *Server) list(kind string) action {
	return func(w http.ResponseWriter, r *http.Request, i sessions.Identity) {
		size := limit(r)
		records, err := s.store.List(r.Context(), i.User.ID, kind, r.URL.Query().Get("after"), size+1)
		if err != nil {
			s.fail(w, err)
			return
		}
		next := ""
		if len(records) > size {
			records = records[:size]
			next = records[size-1].ID
		}
		middleware.JSON(w, 200, map[string]any{"records": records, "next": next})
	}
}
func (s *Server) get(kind string) action {
	return func(w http.ResponseWriter, r *http.Request, i sessions.Identity) {
		record, err := s.store.Get(r.Context(), s.store.DB, i.User.ID, kind, chi.URLParam(r, "id"))
		if err != nil {
			s.fail(w, err)
			return
		}
		if record.Deleted {
			middleware.Error(w, 404, "The item was deleted.")
			return
		}
		middleware.JSON(w, 200, record)
	}
}
func (s *Server) write(kind string, remove bool) action {
	return func(w http.ResponseWriter, r *http.Request, i sessions.Identity) {
		var input struct {
			Base int64           `json:"base"`
			Data json.RawMessage `json:"data"`
		}
		if !middleware.Decode(w, r, &input) {
			return
		}
		if input.Base < 0 || (remove && len(input.Data) > 0) {
			s.fail(w, storage.ErrInvalid)
			return
		}
		tx, err := s.store.DB.Begin(r.Context(), nil)
		if err != nil {
			s.fail(w, err)
			return
		}
		defer tx.Rollback()
		if err := postgresdb.LockOwner(r.Context(), tx.Tx, i.User.ID); err != nil {
			s.fail(w, err)
			return
		}
		result, conflict, err := s.store.Apply(r.Context(), tx, i.User.ID, storage.Mutation{Kind: kind, RecordID: chi.URLParam(r, "id"), Base: input.Base, Delete: remove, Data: input.Data})
		if err != nil {
			s.fail(w, err)
			return
		}
		if conflict {
			middleware.JSON(w, 409, syncengine.Result{Status: "conflict", Record: result})
			return
		}
		if err = tx.Commit(); err != nil {
			s.fail(w, err)
			return
		}
		s.engine.Notify(i.User.ID)
		status := 200
		if input.Base == 0 {
			status = 201
		}
		middleware.JSON(w, status, result)
	}
}
func (s *Server) revisions(w http.ResponseWriter, r *http.Request, i sessions.Identity) {
	before, _ := strconv.ParseInt(r.URL.Query().Get("before"), 10, 64)
	result, err := notes.Revisions(r.Context(), s.store.DB.DB, i.User.ID, chi.URLParam(r, "id"), before, limit(r))
	if err != nil {
		s.fail(w, err)
		return
	}
	middleware.JSON(w, 200, result)
}
func (s *Server) search(w http.ResponseWriter, r *http.Request, i sessions.Identity) {
	query := r.URL.Query()
	filter := search.Filter{Folder: query.Get("folder"), Tag: query.Get("tag")}
	if filter.Folder != "" && !storage.ValidID(filter.Folder) || filter.Tag != "" && !storage.ValidID(filter.Tag) {
		s.searchFailure(w, search.ErrQueryLimit)
		return
	}
	if value := query.Get("favorite"); value != "" {
		favorite, err := strconv.ParseBool(value)
		if err != nil {
			s.searchFailure(w, search.ErrQueryLimit)
			return
		}
		filter.Favorite = &favorite
	}
	offset, _ := strconv.Atoi(query.Get("offset"))
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	records, err := s.searcher.Notes(ctx, i.User.ID, query.Get("q"), filter, limit(r), max(offset, 0))
	if err != nil {
		s.searchFailure(w, err)
		return
	}
	middleware.JSON(w, 200, records)
}

func (s *Server) searchDiagnostics(w http.ResponseWriter, r *http.Request, i sessions.Identity) {
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	result, err := s.searcher.Diagnostics(ctx, i.User.ID)
	if err == nil && !s.config.DisableKnowledgeGraphs {
		result.GraphNodes, err = knowledge.CountNodes(ctx, s.store.DB.DB, i.User.ID)
	}
	if err == nil && s.indexer != nil && s.localAI.CanManage(i.User.Email) {
		progress, progressErr := s.indexer.Progress(ctx, i.User.ID)
		if progressErr == nil {
			result.Vectors = progress.Vectors
		}
	}
	if err != nil {
		s.searchFailure(w, err)
		return
	}
	middleware.JSON(w, 200, result)
}

func (s *Server) searchFailure(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, context.Canceled):
		return
	case errors.Is(err, search.ErrQueryLimit):
		middleware.Error(w, 422, "The search query, filters, or page are outside the supported limits.")
	case errors.Is(err, search.ErrMemoryLimit):
		middleware.Error(w, 503, "This workspace exceeds its search index memory limit.")
	case errors.Is(err, search.ErrBusy), errors.Is(err, context.DeadlineExceeded):
		middleware.Error(w, 503, "Search is temporarily busy. Try again in a moment.")
	default:
		s.fail(w, err)
	}
}
