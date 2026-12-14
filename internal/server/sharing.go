package server

import (
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	"noted/internal/middleware"
	"noted/internal/sessions"
	"noted/internal/shares"
	"noted/internal/storage"
)

func publicShareHeaders(w http.ResponseWriter) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Robots-Tag", "noindex, nofollow, noarchive")
}

func (s *Server) shareStatus(w http.ResponseWriter, r *http.Request, i sessions.Identity) {
	status, err := s.shares.Status(r.Context(), i.User.ID, chi.URLParam(r, "id"))
	if err != nil {
		s.fail(w, err)
		return
	}
	s.writeShareStatus(w, status)
}

func (s *Server) writeShareStatus(w http.ResponseWriter, status shares.Status) {
	if status.Enabled {
		status.URL = s.config.PublicURL + "/share/" + status.Token
		status.Live = s.presence.Count(status.Token)
	}
	middleware.JSON(w, 200, status)
}

func (s *Server) changeShare(w http.ResponseWriter, r *http.Request, i sessions.Identity) {
	var settings *shares.Settings
	if r.Method == http.MethodPut {
		settings = new(shares.Settings)
		if !middleware.Decode(w, r, settings) {
			return
		}
	}
	status, previous, err := s.shares.Update(r.Context(), i.User.ID, chi.URLParam(r, "id"), settings)
	if err != nil {
		s.fail(w, err)
		return
	}
	s.presence.Notify(previous)
	s.writeShareStatus(w, status)
}

func (s *Server) sharedDocument(w http.ResponseWriter, r *http.Request) {
	publicShareHeaders(w)
	token := chi.URLParam(r, "token")
	if !shares.ValidToken(token) {
		s.fail(w, storage.ErrMissing)
		return
	}
	doc, err := s.shares.Document(r.Context(), token)
	if err != nil {
		s.fail(w, err)
		return
	}
	middleware.JSON(w, 200, doc)
}

func (s *Server) sharedEvents(w http.ResponseWriter, r *http.Request) {
	publicShareHeaders(w)
	token, visit := chi.URLParam(r, "token"), r.URL.Query().Get("visit")
	if r.Header.Get("Sec-Fetch-Site") == "cross-site" {
		middleware.Error(w, 403, "Viewer events require the same site.")
		return
	}
	if !shares.ValidToken(token) || !storage.ValidID(visit) {
		s.fail(w, storage.ErrMissing)
		return
	}
	if _, err := s.shares.Version(r.Context(), token); err != nil {
		s.fail(w, err)
		return
	}

	flusher, ok := w.(http.Flusher)
	if !ok {
		middleware.Error(w, 500, "Streaming unavailable.")
		return
	}
	changes, leave, ok := s.presence.Join(token, visit)
	if !ok {
		w.Header().Set("Retry-After", "20")
		middleware.Error(w, 503, "Viewer counter is busy.")
		return
	}
	defer leave()

	version, err := s.shares.RecordVisit(r.Context(), token, visit)
	if err != nil {
		s.fail(w, err)
		return
	}

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("X-Accel-Buffering", "no")
	controller := http.NewResponseController(w)
	send := func(message string) bool {
		_ = controller.SetWriteDeadline(time.Now().Add(8 * time.Second))
		_, err := fmt.Fprint(w, message)
		if err == nil {
			flusher.Flush()
		}
		return err == nil
	}
	lastCount := s.presence.Count(token)
	if !send(fmt.Sprintf("event: presence\ndata: %d\n\nevent: refresh\ndata: ready\n\n", lastCount)) {
		return
	}
	heartbeat := time.NewTicker(12 * time.Second)
	defer heartbeat.Stop()
	for {
		var keepalive bool
		select {
		case <-r.Context().Done():
			return
		case <-s.ctx.Done():
			return
		case <-changes:
		case <-heartbeat.C:
			keepalive = true
		}
		current, err := s.shares.Version(r.Context(), token)
		if errors.Is(err, sql.ErrNoRows) {
			send("event: unavailable\ndata: revoked\n\n")
			return
		}
		if err != nil {
			return
		}
		if current != version {
			version = current
			if !send("event: refresh\ndata: updated\n\n") {
				return
			}
		}
		if count := s.presence.Count(token); count != lastCount {
			lastCount = count
			if !send(fmt.Sprintf("event: presence\ndata: %d\n\n", count)) {
				return
			}
		} else if keepalive && !send(": keepalive\n\n") {
			return
		}
	}
}
