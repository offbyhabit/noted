package server

import (
	"fmt"
	"net/http"
	"strconv"
	"time"

	"noted/internal/knowledge"
	"noted/internal/middleware"
	"noted/internal/sessions"
	"noted/internal/storage"
)

func (s *Server) pull(w http.ResponseWriter, r *http.Request, i sessions.Identity) {
	q := r.URL.Query()
	cursor, err := strconv.ParseInt(q.Get("cursor"), 10, 64)
	if err != nil {
		s.fail(w, storage.ErrInvalid)
		return
	}
	feed, err := s.engine.Pull(r.Context(), i.User.ID, q.Get("device"), cursor)
	if err != nil {
		s.fail(w, err)
		return
	}
	middleware.JSON(w, 200, feed)
}
func (s *Server) push(w http.ResponseWriter, r *http.Request, i sessions.Identity) {
	var request struct {
		Device   string           `json:"device"`
		Mutation storage.Mutation `json:"mutation"`
	}
	if !middleware.Decode(w, r, &request) {
		return
	}
	if request.Mutation.Kind == knowledge.Kind {
		if _, supported := s.store.Domains[request.Mutation.Kind]; !supported {
			middleware.JSON(w, 503, map[string]string{
				"error": "Knowledge graph synchronization is temporarily unavailable.",
				"code":  "graph_sync_unavailable",
			})
			return
		}
	}
	result, err := s.engine.Push(r.Context(), i.User.ID, request.Device, request.Mutation)
	if err != nil {
		s.fail(w, err)
		return
	}
	middleware.JSON(w, 200, result)
}
func (s *Server) events(w http.ResponseWriter, r *http.Request, i sessions.Identity) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		middleware.Error(w, 500, "Streaming unavailable.")
		return
	}
	ch, unsubscribe := s.engine.Subscribe(i.User.ID)
	defer unsubscribe()
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("X-Accel-Buffering", "no")
	ticker := time.NewTicker(20 * time.Second)
	defer ticker.Stop()
	controller := http.NewResponseController(w)
	send := func(event string) bool {
		_ = controller.SetWriteDeadline(time.Now().Add(10 * time.Second))
		_, err := fmt.Fprint(w, event)
		if err == nil {
			flusher.Flush()
		}
		return err == nil
	}
	if !send("event: change\ndata: available\n\n") {
		return
	}
	for {
		event := ": keepalive\n\n"
		select {
		case <-r.Context().Done():
			return
		case <-s.ctx.Done():
			return
		case <-ticker.C:
		case <-ch:
			event = "event: change\ndata: available\n\n"
		}
		if _, err := sessions.Lookup(r.Context(), s.store.DB, s.token(r)); err != nil {
			return
		}
		if !send(event) {
			return
		}
	}
}
