package server

import (
	"context"
	"errors"
	"net/http"

	"noted/internal/middleware"
	"noted/internal/retrieval"
	"noted/internal/search"
	"noted/internal/sessions"
)

func (s *Server) retrieveKnowledge(w http.ResponseWriter, r *http.Request, identity sessions.Identity) {
	var request retrieval.Request
	if !middleware.DecodeWithin(w, r, &request, 12<<10, "Retrieval requests are limited to 12 KiB.") {
		return
	}
	result, err := s.retriever.Retrieve(r.Context(), identity.User.ID, request)
	switch {
	case err == nil:
		middleware.JSON(w, 200, result)
	case errors.Is(err, retrieval.ErrInput), errors.Is(err, search.ErrQueryLimit):
		middleware.Error(w, 422, "Choose a valid query, knowledge scope, and retrieval limits.")
	case errors.Is(err, retrieval.ErrScope):
		middleware.Error(w, 404, "A requested knowledge source is unavailable.")
	case errors.Is(err, retrieval.ErrBusy), errors.Is(err, search.ErrBusy), errors.Is(err, search.ErrMemoryLimit):
		w.Header().Set("Retry-After", "2")
		middleware.Error(w, 503, "Knowledge retrieval is currently at capacity.")
	case errors.Is(err, context.Canceled):
		return
	case errors.Is(err, context.DeadlineExceeded):
		middleware.Error(w, 504, "Knowledge retrieval timed out.")
	default:
		s.fail(w, err)
	}
}
