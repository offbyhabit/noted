package users

import (
	"context"
	"database/sql"
	"errors"
	"net/mail"
	"strings"
	"time"

	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"noted/internal/postgresdb"
)

type User struct {
	ID        string `json:"id"`
	Email     string `json:"email"`
	Name      string `json:"name"`
	CreatedAt int64  `json:"createdAt"`
}

type userRow struct {
	ID        string `gorm:"primaryKey"`
	Email     string
	Name      string
	Password  string
	CreatedAt time.Time
}

func (userRow) TableName() string { return "users" }

func (row userRow) user() User {
	return User{ID: row.ID, Email: row.Email, Name: row.Name, CreatedAt: row.CreatedAt.UnixMilli()}
}

var ErrEmail = errors.New("enter a valid email address")
var ErrName = errors.New("name must contain 1 to 100 bytes")
var ErrTaken = errors.New("an account already uses that email address")

func Clean(name, email string) (string, string, error) {
	name = strings.TrimSpace(name)
	if !validName(name) {
		return "", "", ErrName
	}
	email, err := NormalizeEmail(email)
	if err != nil {
		return "", "", err
	}
	return name, email, nil
}

func NormalizeEmail(email string) (string, error) {
	email = strings.ToLower(strings.TrimSpace(email))
	address, err := mail.ParseAddress(email)
	if err != nil || len(email) > 254 || address.Address != email || !strings.Contains(email, "@") {
		return "", ErrEmail
	}
	return email, nil
}

func validName(name string) bool {
	return len(name) > 0 && len(name) <= 100 && !strings.ContainsRune(name, 0)
}

func Create(ctx context.Context, tx *postgresdb.Transaction, name, email, passwordHash string) (User, error) {
	row := userRow{ID: uuid.NewString(), Email: email, Name: name, Password: passwordHash, CreatedAt: time.Now().UTC().Truncate(time.Millisecond)}
	result := tx.ORM.WithContext(ctx).Clauses(clause.OnConflict{DoNothing: true}).Create(&row)
	if result.Error != nil {
		return User{}, result.Error
	}
	if result.RowsAffected == 0 {
		return User{}, ErrTaken
	}
	return row.user(), nil
}

func Credentials(ctx context.Context, db *postgresdb.Database, email string) (User, string, error) {
	var row userRow
	err := db.ORM.WithContext(ctx).Where("lower(email) = ?", strings.ToLower(strings.TrimSpace(email))).Take(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		err = sql.ErrNoRows
	}
	if err != nil {
		return User{}, "", err
	}
	return row.user(), row.Password, nil
}

func Update(ctx context.Context, db *postgresdb.Database, owner, name string) (User, error) {
	name = strings.TrimSpace(name)
	if !validName(name) {
		return User{}, ErrName
	}
	var row userRow
	result := db.ORM.WithContext(ctx).Model(&row).Where("id = ?", owner).
		Clauses(clause.Returning{Columns: []clause.Column{{Name: "id"}, {Name: "email"}, {Name: "name"}, {Name: "created_at"}}}).
		Update("name", name)
	if result.Error != nil {
		return User{}, result.Error
	}
	if result.RowsAffected != 1 {
		return User{}, sql.ErrNoRows
	}
	return row.user(), nil
}
