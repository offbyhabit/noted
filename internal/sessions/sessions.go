package sessions

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"github.com/google/uuid"
	"net/http"
	"noted/internal/postgresdb"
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
func Issue(ctx context.Context, tx *postgresdb.Transaction, owner, previous, label string) (string, error) {
	if previous != "" {
		digest := sha256.Sum256([]byte(previous))
		if _, err := tx.ExecContext(ctx, "DELETE FROM sessions WHERE digest=$1", digest[:]); err != nil {
			return "", err
		}
	}
	if _, err := tx.ExecContext(ctx, "DELETE FROM sessions WHERE owner=$1 AND expires_at<=$2", owner, time.Now()); err != nil {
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
	now := time.Now().UTC().Truncate(time.Millisecond)
	row := sessionRow{ID: uuid.NewString(), Owner: owner, Digest: digest[:], Label: label, CreatedAt: now, ExpiresAt: now.Add(Lifetime)}
	return token, tx.ORM.WithContext(ctx).Create(&row).Error
}

type sessionRow struct {
	ID        string `gorm:"primaryKey"`
	Owner     string
	Digest    []byte
	Label     string
	CreatedAt time.Time
	ExpiresAt time.Time
}

func (sessionRow) TableName() string { return "sessions" }

func Lookup(ctx context.Context, db *postgresdb.Database, token string) (Identity, error) {
	var identity Identity
	if len(token) != 43 {
		return identity, sql.ErrNoRows
	}
	digest := sha256.Sum256([]byte(token))
	var userCreated, sessionCreated, sessionExpires time.Time
	err := db.QueryRowContext(ctx, `SELECT u.id,u.email,u.name,u.created_at,s.id,s.label,s.created_at,s.expires_at
		FROM sessions s JOIN users u ON u.id=s.owner WHERE s.digest=$1 AND s.expires_at>$2`, digest[:], time.Now()).
		Scan(&identity.User.ID, &identity.User.Email, &identity.User.Name, &userCreated, &identity.Session.ID, &identity.Session.Label, &sessionCreated, &sessionExpires)
	if err != nil {
		return Identity{}, err
	}
	identity.User.CreatedAt = userCreated.UnixMilli()
	identity.Session.CreatedAt = sessionCreated.UnixMilli()
	identity.Session.ExpiresAt = sessionExpires.UnixMilli()
	identity.Session.Current = true
	return identity, nil
}

func List(ctx context.Context, db *postgresdb.Database, identity Identity) ([]Session, error) {
	var rows []sessionRow
	err := db.ORM.WithContext(ctx).Select("id", "label", "created_at", "expires_at").
		Where("owner = ? AND expires_at > ?", identity.User.ID, time.Now()).
		Order("created_at DESC").Find(&rows).Error
	if err != nil {
		return nil, err
	}
	list := make([]Session, 0, len(rows))
	for _, row := range rows {
		list = append(list, Session{ID: row.ID, Label: row.Label, CreatedAt: row.CreatedAt.UnixMilli(), ExpiresAt: row.ExpiresAt.UnixMilli(), Current: row.ID == identity.Session.ID})
	}
	return list, nil
}
