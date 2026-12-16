package server

import (
	"errors"
	"net/http"
	"time"

	"noted/internal/middleware"
	"noted/internal/recovery"
)

func (s *Server) requestPasswordReset(w http.ResponseWriter, r *http.Request) {
	if !s.allowRecovery(w, r, &s.resetSend) {
		return
	}
	var input struct {
		Email string `json:"email"`
	}
	if !middleware.Decode(w, r, &input) {
		return
	}
	if err := s.recovery.Enqueue(input.Email); err != nil {
		if errors.Is(err, recovery.ErrBusy) {
			w.Header().Set("Retry-After", "60")
			middleware.Error(w, 503, "Password recovery is busy. Try again in a minute.")
			return
		}
		s.fail(w, err)
		return
	}
	middleware.JSON(w, 202, map[string]string{"message": "If an account uses that address, a reset code will be sent to it."})
}

func (s *Server) confirmPasswordReset(w http.ResponseWriter, r *http.Request) {
	if !s.allowRecovery(w, r, &s.resetCode) {
		return
	}
	var input struct {
		Email    string `json:"email"`
		Code     string `json:"code"`
		Password string `json:"password"`
	}
	if !middleware.Decode(w, r, &input) {
		return
	}
	ctx := r.Context()
	started := time.Now()
	select {
	case s.hashSlots <- struct{}{}:
	case <-ctx.Done():
		return
	}
	owner, err := func() (string, error) {
		defer func() { <-s.hashSlots }()
		return s.recovery.Confirm(ctx, input.Email, input.Code, input.Password)
	}()
	if errors.Is(err, recovery.ErrCode) {
		// Keep missing-account and rejected-code responses on the same timing
		// floor, without holding the database or a password hashing slot.
		if wait := 100*time.Millisecond - time.Since(started); wait > 0 {
			timer := time.NewTimer(wait)
			defer timer.Stop()
			select {
			case <-ctx.Done():
				return
			case <-timer.C:
			}
		}
		middleware.Error(w, 422, "The reset code is invalid or expired. Request a new code if needed.")
		return
	}
	if err != nil {
		s.fail(w, err)
		return
	}
	s.engine.Notify(owner)
	w.WriteHeader(204)
}

func (s *Server) allowRecovery(w http.ResponseWriter, r *http.Request, limit *middleware.Limiter) bool {
	if s.recovery == nil {
		middleware.Error(w, 503, "Password recovery is unavailable on this server.")
		return false
	}
	if !limit.Allow(r) {
		w.Header().Set("Retry-After", "60")
		middleware.Error(w, 429, "Too many reset attempts. Try again in a minute.")
		return false
	}
	if r.ContentLength > 2048 {
		middleware.Error(w, 413, "Password recovery requests are limited to 2 KiB.")
		return false
	}
	r.Body = http.MaxBytesReader(w, r.Body, 2048)
	return true
}
