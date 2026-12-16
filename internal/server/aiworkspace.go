package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	"noted/internal/aiworkspace"
	"noted/internal/localai"
	"noted/internal/middleware"
	"noted/internal/retrieval"
	"noted/internal/search"
	"noted/internal/sessions"
)

func (s *Server) listConversations(w http.ResponseWriter, r *http.Request, i sessions.Identity) {
	result, err := s.ai.List(r.Context(), i.User.ID, r.URL.Query().Get("after"))
	if err != nil {
		s.workspaceAIFailure(w, err)
		return
	}
	middleware.JSON(w, 200, result)
}

func (s *Server) createConversation(w http.ResponseWriter, r *http.Request, i sessions.Identity) {
	result, err := s.ai.Create(r.Context(), i.User.ID)
	if err != nil {
		s.workspaceAIFailure(w, err)
		return
	}
	middleware.JSON(w, 201, result)
}

func (s *Server) conversationDetail(w http.ResponseWriter, r *http.Request, i sessions.Identity) {
	result, err := s.ai.Detail(r.Context(), i.User.ID, chi.URLParam(r, "id"))
	if err != nil {
		s.workspaceAIFailure(w, err)
		return
	}
	middleware.JSON(w, 200, result)
}

func (s *Server) deleteConversation(w http.ResponseWriter, r *http.Request, i sessions.Identity) {
	if err := s.ai.Delete(r.Context(), i.User.ID, chi.URLParam(r, "id")); err != nil {
		s.workspaceAIFailure(w, err)
		return
	}
	w.WriteHeader(204)
}

func readAIRequest(w http.ResponseWriter, r *http.Request, request *aiworkspace.Request) bool {
	if r.ContentLength > 28<<10 {
		middleware.Error(w, 413, "Local AI requests are limited to 28 KiB.")
		return false
	}
	r.Body = http.MaxBytesReader(w, r.Body, 28<<10)
	return middleware.Decode(w, r, request)
}

func (s *Server) previewContext(w http.ResponseWriter, r *http.Request, i sessions.Identity) {
	var request aiworkspace.Request
	if !readAIRequest(w, r, &request) {
		return
	}
	if request.Provider != "" && (s.localAI == nil || !s.localAI.CanManage(i.User.Email)) {
		middleware.Error(w, 403, "Local model selection is unavailable for this account.")
		return
	}
	result, err := s.ai.Preview(r.Context(), i.User.ID, request)
	if err != nil {
		s.workspaceAIFailure(w, err)
		return
	}
	middleware.JSON(w, 200, result)
}

func (s *Server) compareResponse(w http.ResponseWriter, r *http.Request, i sessions.Identity) {
	var request aiworkspace.Request
	if !readAIRequest(w, r, &request) {
		return
	}
	s.workspaceStream(w, r, func(send aiworkspace.Emit) error {
		return s.ai.Compare(r.Context(), i.User.ID, request, send)
	})
}

func (s *Server) streamConversation(w http.ResponseWriter, r *http.Request, i sessions.Identity) {
	var request aiworkspace.Request
	if !readAIRequest(w, r, &request) {
		return
	}
	s.workspaceStream(w, r, func(send aiworkspace.Emit) error {
		return s.ai.Generate(r.Context(), i.User.ID, chi.URLParam(r, "id"), request, send)
	})
}

func (s *Server) workspaceStream(w http.ResponseWriter, r *http.Request, run func(aiworkspace.Emit) error) {
	if _, ok := w.(http.Flusher); !ok {
		middleware.Error(w, 503, "Response streaming is unavailable.")
		return
	}
	controller := http.NewResponseController(w)
	started := false
	send := func(event string, data any) error {
		payload, err := json.Marshal(data)
		if err != nil {
			return err
		}
		if !started {
			w.Header().Set("Content-Type", "text/event-stream")
			w.Header().Set("X-Accel-Buffering", "no")
			started = true
		}
		_ = controller.SetWriteDeadline(time.Now().Add(8 * time.Second))
		if _, err := w.Write([]byte("event: " + event + "\ndata: " + string(payload) + "\n\n")); err != nil {
			return err
		}
		return controller.Flush()
	}
	if err := run(send); err != nil && r.Context().Err() == nil {
		if !started {
			s.workspaceAIFailure(w, err)
			return
		}
		_, message := workspaceAIError(err)
		_ = send("error", map[string]string{"error": message})
	}
}

func (s *Server) workspaceAIFailure(w http.ResponseWriter, err error) {
	if errors.Is(err, context.Canceled) {
		return
	}
	status, message := workspaceAIError(err)
	if status == 500 {
		s.fail(w, err)
		return
	}
	middleware.Error(w, status, message)
}

func workspaceAIError(err error) (int, string) {
	switch {
	case errors.Is(err, aiworkspace.ErrMissing), errors.Is(err, retrieval.ErrScope):
		return 404, "The conversation or selected source is unavailable."
	case errors.Is(err, aiworkspace.ErrBudget):
		return 422, "The prompt exceeds the model context window. Shorten the question or select a larger model."
	case errors.Is(err, aiworkspace.ErrInput), errors.Is(err, retrieval.ErrInput):
		return 422, "Check the question, selected sources, and retrieval limits."
	case errors.Is(err, aiworkspace.ErrConflict):
		return 409, "The conversation has changed, is full, or has a response in progress."
	case errors.Is(err, aiworkspace.ErrDisabled):
		return 403, "Configure a local provider to generate responses."
	case errors.Is(err, retrieval.ErrBusy), errors.Is(err, search.ErrBusy), errors.Is(err, search.ErrMemoryLimit):
		return 503, "Knowledge retrieval is currently at capacity."
	case errors.Is(err, localai.ErrMissing), errors.Is(err, localai.ErrModel), errors.Is(err, localai.ErrInvalid),
		errors.Is(err, localai.ErrBusy), errors.Is(err, localai.ErrUnavailable), errors.Is(err, localai.ErrResponse),
		errors.Is(err, localai.ErrCredentials), errors.Is(err, localai.ErrDestination), errors.Is(err, context.DeadlineExceeded):
		return aiError(err)
	default:
		return 500, "The response could not be completed."
	}
}
