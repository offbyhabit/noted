package users

import (
	"context"
	"database/sql"
	"errors"
	"github.com/google/uuid"
	"net/mail"
	"noted/internal/storage"
	"strings"
)

type User struct {
	ID        string `json:"id"`
	Email     string `json:"email"`
	Name      string `json:"name"`
	CreatedAt int64  `json:"createdAt"`
}

var ErrEmail = errors.New("enter a valid email address")
var ErrName = errors.New("name must contain 1 to 100 bytes")
var ErrTaken = errors.New("an account already uses that email address")

func Clean(name, email string) (string, string, error) {
	name = strings.TrimSpace(name)
	email = strings.ToLower(strings.TrimSpace(email))
	if len(name) == 0 || len(name) > 100 {
		return "", "", ErrName
	}
	address, err := mail.ParseAddress(email)
	if err != nil || len(email) > 254 || address.Address != email || !strings.Contains(email, "@") {
		return "", "", ErrEmail
	}
	return name, email, nil
}
func Create(ctx context.Context, tx *sql.Tx, name, email, passwordHash string) (User, error) {
	u := User{uuid.NewString(), email, name, storage.Now()}
	result, err := tx.ExecContext(ctx, "INSERT INTO users(id,email,name,password,created_at) VALUES (?,?,?,?,?) ON CONFLICT(email) DO NOTHING", u.ID, u.Email, u.Name, passwordHash, u.CreatedAt)
	if err != nil {
		return User{}, err
	}
	affected, err := result.RowsAffected()
	if err == nil && affected == 0 {
		return User{}, ErrTaken
	}
	return u, err
}
func Credentials(ctx context.Context, db *sql.DB, email string) (User, string, error) {
	var u User
	var hash string
	err := db.QueryRowContext(ctx, "SELECT id,email,name,password,created_at FROM users WHERE email=?", strings.TrimSpace(email)).Scan(&u.ID, &u.Email, &u.Name, &hash, &u.CreatedAt)
	return u, hash, err
}
func Update(ctx context.Context, db *sql.DB, owner, name string) (User, error) {
	var u User
	name = strings.TrimSpace(name)
	if len(name) == 0 || len(name) > 100 {
		return u, ErrName
	}
	err := db.QueryRowContext(ctx, "UPDATE users SET name=? WHERE id=? RETURNING id,email,name,created_at", name, owner).Scan(&u.ID, &u.Email, &u.Name, &u.CreatedAt)
	return u, err
}
