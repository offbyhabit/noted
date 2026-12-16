package server

import (
	"context"
	"errors"
	"net/http"
	"time"

	"noted/internal/indexing"
	"noted/internal/middleware"
	"noted/internal/sessions"
)

func (s *Server) indexProgress(w http.ResponseWriter, r *http.Request, identity sessions.Identity) {
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	progress, err := s.indexer.Progress(ctx, identity.User.ID)
	if err != nil {
		s.indexFailure(w, err)
		return
	}
	middleware.JSON(w, 200, progress)
}

func (s *Server) configureIndex(w http.ResponseWriter, r *http.Request, identity sessions.Identity) {
	var input indexing.Configuration
	if !middleware.Decode(w, r, &input) {
		return
	}
	if err := s.indexer.Configure(r.Context(), identity.User.ID, input); err != nil {
		s.indexFailure(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) rebuildIndex(w http.ResponseWriter, r *http.Request, identity sessions.Identity) {
	if err := s.indexer.Rebuild(r.Context(), identity.User.ID); err != nil {
		s.indexFailure(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) cancelIndex(w http.ResponseWriter, r *http.Request, identity sessions.Identity) {
	if err := s.indexer.Cancel(r.Context(), identity.User.ID); err != nil {
		s.indexFailure(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) indexFailure(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, indexing.ErrConfiguration):
		middleware.Error(w, 422, "Choose a local embedding provider and valid chunk limits.")
	case errors.Is(err, indexing.ErrNoProfile):
		middleware.Error(w, 404, "Configure an embedding provider first.")
	case errors.Is(err, context.Canceled):
		return
	default:
		s.fail(w, err)
	}
}
