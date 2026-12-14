package sessions

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"github.com/google/uuid"
	"net/http"
	"noted/internal/storage"
	"noted/internal/users"
	"time"
	"unicode/utf8"
)

const Lifetime = 30 * 24 * time.Hour

type Session struct {
	ID        string `json:"id"`
	Label     string `json:"label"`
	CreatedAt int64  `json:"createdAt"`
	ExpiresAt int64  `json:"expiresAt"`
	Current   bool   `json:"current"`
}
type Identity struct {
	User    users.User
	Session Session
}

func CookieName(secure bool) string {
	if secure {
		return "__Host-noted"
	}
	return "noted_dev"
}
func Cookie(w http.ResponseWriter, secure bool, token string) {
	age := int(Lifetime.Seconds())
	if token == "" {
		age = -1
	}
	http.SetCookie(w, &http.Cookie{Name: CookieName(secure), Value: token, Path: "/", HttpOnly: true, Secure: secure, SameSite: http.SameSiteLaxMode, MaxAge: age})
}
func Issue(ctx context.Context, tx *sql.Tx, owner, previous, label string) (string, error) {
	if previous != "" {
		digest := sha256.Sum256([]byte(previous))
		if _, err := tx.ExecContext(ctx, "DELETE FROM sessions WHERE digest=?", digest[:]); err != nil {
			return "", err
		}
	}
	if _, err := tx.ExecContext(ctx, "DELETE FROM sessions WHERE owner=? AND expires_at<=?", owner, storage.Now()); err != nil {
		return "", err
	}
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return "", err
	}
	token := base64.RawURLEncoding.EncodeToString(secret)
	digest := sha256.Sum256([]byte(token))
	if len(label) > 180 {
		label = label[:180]
	}
	if !utf8.ValidString(label) {
		label = "Browser"
	}
	if label == "" {
		label = "Browser"
	}
	_, err := tx.ExecContext(ctx, "INSERT INTO sessions VALUES (?,?,?,?,?,?)", uuid.NewString(), owner, digest[:], label, storage.Now(), time.Now().Add(Lifetime).UnixMilli())
	return token, err
}
func Lookup(ctx context.Context, db *sql.DB, token string) (Identity, error) {
	var identity Identity
	if len(token) != 43 {
		return identity, sql.ErrNoRows
	}
	digest := sha256.Sum256([]byte(token))
	err := db.QueryRowContext(ctx, `SELECT u.id,u.email,u.name,u.created_at,s.id,s.label,s.created_at,s.expires_at FROM sessions s JOIN users u ON u.id=s.owner WHERE s.digest=? AND s.expires_at>?`, digest[:], storage.Now()).Scan(&identity.User.ID, &identity.User.Email, &identity.User.Name, &identity.User.CreatedAt, &identity.Session.ID, &identity.Session.Label, &identity.Session.CreatedAt, &identity.Session.ExpiresAt)
	identity.Session.Current = true
	return identity, err
}
func List(ctx context.Context, db *sql.DB, identity Identity) ([]Session, error) {
	rows, err := db.QueryContext(ctx, "SELECT id,label,created_at,expires_at FROM sessions WHERE owner=? AND expires_at>? ORDER BY created_at DESC", identity.User.ID, storage.Now())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []Session{}
	for rows.Next() {
		var s Session
		if err = rows.Scan(&s.ID, &s.Label, &s.CreatedAt, &s.ExpiresAt); err != nil {
			return nil, err
		}
		s.Current = s.ID == identity.Session.ID
		list = append(list, s)
	}
	return list, rows.Err()
}
