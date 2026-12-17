package server

import (
	"context"
	"database/sql"
	"errors"
	"net/http"

	"github.com/go-chi/chi/v5"
	"noted/internal/aiworkspace"
	"noted/internal/apitokens"
	"noted/internal/auth"
	"noted/internal/middleware"
	"noted/internal/sessions"
	"noted/internal/shares"
	"noted/internal/storage"
	"noted/internal/users"
)

func (s *Server) hashSlot(w http.ResponseWriter, r *http.Request) bool {
	if !s.limiter.Allow(r) {
		w.Header().Set("Retry-After", "60")
		middleware.Error(w, 429, "Too many attempts. Try again in a minute.")
		return false
	}
	select {
	case s.hashSlots <- struct{}{}:
		return true
	case <-r.Context().Done():
		return false
	}
}
func (s *Server) authenticate(register bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if register && !s.config.Registration {
			middleware.Error(w, 403, "Registration is closed.")
			return
		}
		var input struct {
			Email    string `json:"email"`
			Password string `json:"password"`
			Name     string `json:"name"`
		}
		if !middleware.Decode(w, r, &input) || !s.hashSlot(w, r) {
			return
		}
		defer func() { <-s.hashSlots }()
		ctx := r.Context()
		var user users.User
		var hash string
		var err error
		if register {
			input.Name, input.Email, err = users.Clean(input.Name, input.Email)
			if err == nil {
				hash, err = auth.Hash(input.Password)
			}
			if err != nil {
				s.fail(w, err)
				return
			}
		} else {
			user, hash, err = users.Credentials(ctx, s.store.DB, input.Email)
			if errors.Is(err, sql.ErrNoRows) {
				hash = s.dummyHash
			} else if err != nil {
				s.fail(w, err)
				return
			}
			if !auth.Verify(input.Password, hash) || user.ID == "" {
				middleware.Error(w, 401, "Email or password is incorrect.")
				return
			}
		}
		tx, err := s.store.DB.Begin(ctx, nil)
		if err != nil {
			s.fail(w, err)
			return
		}
		defer tx.Rollback()
		status := http.StatusOK
		if register {
			user, err = users.Create(ctx, tx, input.Name, input.Email, hash)
			status = http.StatusCreated
			if err != nil {
				s.fail(w, err)
				return
			}
		} else {
			var stored string
			err = tx.QueryRowContext(ctx, "SELECT password FROM users WHERE id=$1 FOR NO KEY UPDATE", user.ID).Scan(&stored)
			if err != nil || stored != hash {
				middleware.Error(w, 401, "Sign in again.")
				return
			}
		}
		token, err := sessions.Issue(ctx, tx, user.ID, s.token(r), r.UserAgent())
		if err == nil {
			err = tx.Commit()
		}
		if err != nil {
			s.fail(w, err)
			return
		}
		sessions.Cookie(w, s.secure, token)
		middleware.JSON(w, status, user)
	}
}
func (s *Server) logout(w http.ResponseWriter, r *http.Request, i sessions.Identity) {
	_, err := s.store.DB.ExecContext(r.Context(), "DELETE FROM sessions WHERE owner=$1 AND id=$2", i.User.ID, i.Session.ID)
	if err != nil {
		s.fail(w, err)
		return
	}
	sessions.Cookie(w, s.secure, "")
	s.engine.Notify(i.User.ID)
	w.WriteHeader(204)
}
func (s *Server) updateProfile(w http.ResponseWriter, r *http.Request, i sessions.Identity) {
	var input struct {
		Name string `json:"name"`
	}
	if !middleware.Decode(w, r, &input) {
		return
	}
	u, err := users.Update(r.Context(), s.store.DB, i.User.ID, input.Name)
	if err != nil {
		s.fail(w, err)
		return
	}
	middleware.JSON(w, 200, u)
}
func (s *Server) verify(w http.ResponseWriter, r *http.Request, i sessions.Identity, password string) (string, bool) {
	_, hash, err := users.Credentials(r.Context(), s.store.DB, i.User.Email)
	if err != nil {
		s.fail(w, err)
		return "", false
	}
	if !auth.Verify(password, hash) {
		middleware.Error(w, 403, "Current password is incorrect.")
		return "", false
	}
	return hash, true
}
func (s *Server) password(w http.ResponseWriter, r *http.Request, i sessions.Identity) {
	var input struct {
		Current  string `json:"current"`
		Password string `json:"password"`
	}
	if !middleware.Decode(w, r, &input) || !s.hashSlot(w, r) {
		return
	}
	defer func() { <-s.hashSlots }()
	old, ok := s.verify(w, r, i, input.Current)
	if !ok {
		return
	}
	hash, err := auth.Hash(input.Password)
	if err != nil {
		s.fail(w, err)
		return
	}
	ctx := r.Context()
	tx, err := s.store.DB.Begin(ctx, nil)
	if err != nil {
		s.fail(w, err)
		return
	}
	defer tx.Rollback()
	result, err := tx.ExecContext(ctx, "UPDATE users SET password=$1 WHERE id=$2 AND password=$3", hash, i.User.ID, old)
	if err != nil {
		s.fail(w, err)
		return
	}
	count, _ := result.RowsAffected()
	if count != 1 {
		middleware.Error(w, 409, "Password changed on another device.")
		return
	}
	if _, err = tx.ExecContext(ctx, "DELETE FROM sessions WHERE owner=$1", i.User.ID); err != nil {
		s.fail(w, err)
		return
	}
	token, err := sessions.Issue(ctx, tx, i.User.ID, "", r.UserAgent())
	if err == nil {
		err = tx.Commit()
	}
	if err != nil {
		s.fail(w, err)
		return
	}
	sessions.Cookie(w, s.secure, token)
	s.engine.Notify(i.User.ID)
	w.WriteHeader(204)
}
func (s *Server) deleteAccount(w http.ResponseWriter, r *http.Request, i sessions.Identity) {
	var input struct {
		Password string `json:"password"`
	}
	if !middleware.Decode(w, r, &input) || !s.hashSlot(w, r) {
		return
	}
	defer func() { <-s.hashSlots }()
	old, ok := s.verify(w, r, i, input.Password)
	if !ok {
		return
	}
	result, err := s.store.DB.ExecContext(r.Context(), "DELETE FROM users WHERE id=$1 AND password=$2", i.User.ID, old)
	if err != nil {
		s.fail(w, err)
		return
	}
	count, _ := result.RowsAffected()
	if count != 1 {
		middleware.Error(w, 409, "Password changed on another device.")
		return
	}
	s.engine.Notify(i.User.ID)
	sessions.Cookie(w, s.secure, "")
	w.WriteHeader(204)
}
func (s *Server) exportAccount(w http.ResponseWriter, r *http.Request, i sessions.Identity) {
	ctx := r.Context()
	tx, err := s.store.DB.BeginTx(ctx, &sql.TxOptions{ReadOnly: true, Isolation: sql.LevelRepeatableRead})
	if err != nil {
		s.fail(w, err)
		return
	}
	defer tx.Rollback()
	result := map[string]any{"profile": i.User}
	for kind, domain := range s.store.Domains {
		records, err := exportRecords(ctx, tx, "SELECT id,revision,data,updated_at FROM "+domain.Table+" WHERE owner=$1 ORDER BY id", i.User.ID, kind)
		if err != nil {
			s.fail(w, err)
			return
		}
		result[kind] = records
	}
	revisions, err := exportRecords(ctx, tx, "SELECT id,revision,data,updated_at FROM note_revisions WHERE owner=$1 ORDER BY id,revision", i.User.ID, "notes")
	if err != nil {
		s.fail(w, err)
		return
	}
	result["revisions"] = revisions
	result["shares"], err = shares.Export(ctx, tx, i.User.ID)
	if err != nil {
		s.fail(w, err)
		return
	}
	result["aiConversations"], err = aiworkspace.Export(ctx, tx, i.User.ID)
	if err != nil {
		s.fail(w, err)
		return
	}
	result["apiTokens"], err = apitokens.Export(ctx, tx, i.User.ID)
	if err != nil {
		s.fail(w, err)
		return
	}
	if err = tx.Commit(); err != nil {
		s.fail(w, err)
		return
	}
	w.Header().Set("Content-Disposition", `attachment; filename="noted-account.json"`)
	middleware.JSON(w, 200, result)
}
func exportRecords(ctx context.Context, tx *sql.Tx, query, owner, kind string) ([]storage.Record, error) {
	rows, err := tx.QueryContext(ctx, query, owner)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	records := []storage.Record{}
	for rows.Next() {
		record := storage.Record{Kind: kind}
		if err = rows.Scan(&record.ID, &record.Revision, &record.Data, &record.UpdatedAt); err != nil {
			return nil, err
		}
		records = append(records, record)
	}
	return records, rows.Err()
}
func (s *Server) listSessions(w http.ResponseWriter, r *http.Request, i sessions.Identity) {
	list, err := sessions.List(r.Context(), s.store.DB, i)
	if err != nil {
		s.fail(w, err)
		return
	}
	middleware.JSON(w, 200, list)
}
func (s *Server) revoke(w http.ResponseWriter, r *http.Request, i sessions.Identity) {
	id := chi.URLParam(r, "id")
	if !storage.ValidID(id) {
		middleware.Error(w, 404, "Session not found.")
		return
	}
	result, err := s.store.DB.ExecContext(r.Context(), "DELETE FROM sessions WHERE owner=$1 AND id=$2", i.User.ID, id)
	if err != nil {
		s.fail(w, err)
		return
	}
	count, _ := result.RowsAffected()
	if count == 0 {
		middleware.Error(w, 404, "Session not found.")
		return
	}
	if id == i.Session.ID {
		sessions.Cookie(w, s.secure, "")
	}
	s.engine.Notify(i.User.ID)
	w.WriteHeader(204)
}
func (s *Server) revokeAll(w http.ResponseWriter, r *http.Request, i sessions.Identity) {
	_, err := s.store.DB.ExecContext(r.Context(), "DELETE FROM sessions WHERE owner=$1", i.User.ID)
	if err != nil {
		s.fail(w, err)
		return
	}
	sessions.Cookie(w, s.secure, "")
	s.engine.Notify(i.User.ID)
	w.WriteHeader(204)
}
