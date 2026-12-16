package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"

	"noted/internal/localai"
	"noted/internal/middleware"
	"noted/internal/sessions"
	"noted/internal/storage"
)

func (s *Server) localAIConfig(w http.ResponseWriter, _ *http.Request, identity sessions.Identity) {
	allowed := s.localAI.CanManage(identity.User.Email)
	result := struct {
		Manage    bool     `json:"manage"`
		Endpoints []string `json:"endpoints"`
	}{Manage: allowed, Endpoints: []string{}}
	if allowed {
		result.Endpoints = s.localAI.Endpoints()
	}
	middleware.JSON(w, 200, result)
}

func (s *Server) localAIAdmin(next action) http.HandlerFunc {
	return s.protected(func(w http.ResponseWriter, r *http.Request, identity sessions.Identity) {
		if !s.localAI.CanManage(identity.User.Email) {
			middleware.Error(w, http.StatusForbidden, "Local provider management is unavailable for this account.")
			return
		}
		if id := chi.URLParam(r, "id"); id != "" && !storage.ValidID(id) {
			s.aiFailure(w, localai.ErrMissing)
			return
		}
		next(w, r, identity)
	})
}

func (s *Server) listProviders(w http.ResponseWriter, r *http.Request, identity sessions.Identity) {
	result, err := s.localAI.List(r.Context(), identity.User.ID)
	if err != nil {
		s.aiFailure(w, err)
		return
	}
	middleware.JSON(w, http.StatusOK, result)
}

func (s *Server) saveProvider(w http.ResponseWriter, r *http.Request, identity sessions.Identity) {
	var input localai.Change
	if !middleware.Decode(w, r, &input) {
		return
	}
	id := chi.URLParam(r, "id")
	result, err := s.localAI.Save(r.Context(), identity.User.ID, id, input)
	if err != nil {
		s.aiFailure(w, err)
		return
	}
	status := http.StatusOK
	if id == "" {
		status = http.StatusCreated
	}
	middleware.JSON(w, status, result)
}

func (s *Server) deleteProvider(w http.ResponseWriter, r *http.Request, identity sessions.Identity) {
	if err := s.localAI.Delete(r.Context(), identity.User.ID, chi.URLParam(r, "id")); err != nil {
		s.aiFailure(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) probeProvider(w http.ResponseWriter, r *http.Request, identity sessions.Identity) {
	result, err := s.localAI.Health(r.Context(), identity.User.ID, chi.URLParam(r, "id"))
	if err != nil {
		s.aiFailure(w, err)
		return
	}
	middleware.JSON(w, http.StatusOK, result)
}

func (s *Server) embedLocal(w http.ResponseWriter, r *http.Request, identity sessions.Identity) {
	var input struct {
		Input []string `json:"input"`
	}
	if !middleware.Decode(w, r, &input) {
		return
	}
	result, err := s.localAI.Embed(r.Context(), identity.User.ID, chi.URLParam(r, "id"), input.Input)
	if err != nil {
		s.aiFailure(w, err)
		return
	}
	middleware.JSON(w, http.StatusOK, map[string]any{"embeddings": result})
}

func (s *Server) chatLocal(w http.ResponseWriter, r *http.Request, identity sessions.Identity) {
	var input struct {
		Messages []localai.Message `json:"messages"`
		Stream   bool              `json:"stream"`
	}
	if !middleware.Decode(w, r, &input) {
		return
	}
	id := chi.URLParam(r, "id")
	if !input.Stream {
		result, err := s.localAI.Chat(r.Context(), identity.User.ID, id, input.Messages, nil)
		if err != nil {
			s.aiFailure(w, err)
			return
		}
		middleware.JSON(w, http.StatusOK, result)
		return
	}
	if _, ok := w.(http.Flusher); !ok {
		s.aiFailure(w, localai.ErrUnavailable)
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
	result, err := s.localAI.Chat(r.Context(), identity.User.ID, id, input.Messages, func(delta string) error {
		return send("delta", map[string]string{"text": delta})
	})
	if err != nil {
		if r.Context().Err() != nil {
			return
		}
		if !started {
			s.aiFailure(w, err)
			return
		}
		_, message := aiError(err)
		_ = send("error", map[string]string{"error": message})
		return
	}
	result.Text = ""
	_ = send("done", result)
}

func aiError(err error) (int, string) {
	switch {
	case errors.Is(err, localai.ErrMissing):
		return http.StatusNotFound, "The local provider was not found."
	case errors.Is(err, localai.ErrDestination):
		return http.StatusUnprocessableEntity, "The destination or model is outside the approved local provider policy."
	case errors.Is(err, localai.ErrInvalid):
		return http.StatusUnprocessableEntity, "The provider settings or request exceed the supported limits."
	case errors.Is(err, localai.ErrModel):
		return http.StatusUnprocessableEntity, "Configure a model that supports the requested capability."
	case errors.Is(err, localai.ErrBusy):
		return http.StatusTooManyRequests, "The local provider is busy. Try again in a moment."
	case errors.Is(err, localai.ErrCredentials):
		return http.StatusBadGateway, "The local provider could not use the configured credentials."
	case errors.Is(err, context.DeadlineExceeded):
		return http.StatusGatewayTimeout, "The local provider did not respond before its timeout."
	default:
		return http.StatusBadGateway, "The local provider did not return a usable response."
	}
}

func (s *Server) aiFailure(w http.ResponseWriter, err error) {
	if errors.Is(err, context.Canceled) {
		return
	}
	status, message := aiError(err)
	middleware.Error(w, status, message)
}
