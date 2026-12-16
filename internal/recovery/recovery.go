// Package recovery issues short-lived password-reset codes without exposing
// address enrollment to the client's request path.
package recovery

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"errors"
	"fmt"
	"log/slog"
	"math/big"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"noted/internal/auth"
	"noted/internal/users"
)

const (
	codeLifetime = 10 * time.Minute
	codeLength   = 8
)

var (
	ErrCode = errors.New("the recovery code is invalid or expired")
	ErrBusy = errors.New("password recovery is temporarily busy")
)

type Config struct {
	SMTP   SMTPConfig
	Secret string
	Sender Sender
}

type Service struct {
	db     *sql.DB
	key    []byte
	sender Sender
	log    *slog.Logger
	queue  chan string
}

func New(db *sql.DB, config Config, publicURL string, log *slog.Logger) (*Service, error) {
	if config.SMTP.Host == "" && config.Sender == nil {
		return nil, nil
	}
	key, err := base64.StdEncoding.DecodeString(strings.TrimSpace(config.Secret))
	if err != nil || len(key) != 32 {
		return nil, errors.New("PASSWORD_RESET_SECRET must be a base64-encoded 32-byte key")
	}
	sender := config.Sender
	if sender == nil {
		sender, err = newSMTP(config.SMTP, publicURL)
		if err != nil {
			return nil, err
		}
	}
	return &Service{db: db, key: key, sender: sender, log: log, queue: make(chan string, 64)}, nil
}

// Enqueue performs no account lookup or email delivery on the HTTP response
// path. The same request is queued for enrolled and unenrolled addresses.
func (s *Service) Enqueue(email string) error {
	clean, err := users.NormalizeEmail(email)
	if err != nil {
		return err
	}
	select {
	case s.queue <- clean:
		return nil
	default:
		return ErrBusy
	}
}

func (s *Service) Run(ctx context.Context) {
	var workers sync.WaitGroup
	for range 2 {
		workers.Go(func() { s.deliverLoop(ctx) })
	}
	ticker := time.NewTicker(15 * time.Minute)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			workers.Wait()
			return
		case <-ticker.C:
			job, cancel := context.WithTimeout(ctx, 5*time.Second)
			_, err := s.db.ExecContext(job, `DELETE FROM password_recoveries WHERE issued_at < now() - interval '2 hours'`)
			cancel()
			if err != nil && ctx.Err() == nil && s.log != nil {
				s.log.Warn("password recovery cleanup failed")
			}
		}
	}
}

func (s *Service) deliverLoop(ctx context.Context) {
	for ctx.Err() == nil {
		select {
		case <-ctx.Done():
			return
		case email := <-s.queue:
			job, cancel := context.WithTimeout(ctx, 14*time.Second)
			err := s.deliver(job, email)
			cancel()
			if err != nil && ctx.Err() == nil && s.log != nil {
				s.log.Warn("password recovery delivery failed")
			}
		}
	}
}

func (s *Service) digest(parts ...string) []byte {
	mac := hmac.New(sha256.New, s.key)
	for _, part := range parts {
		mac.Write([]byte{0})
		mac.Write([]byte(part))
	}
	return mac.Sum(nil)
}

func (s *Service) deliver(ctx context.Context, email string) error {
	owner, nonce, code, err := s.issue(ctx, email)
	if err != nil || code == "" {
		return err
	}
	if err := s.sender.Send(ctx, email, code); err != nil {
		// Retain the delivery quota even when the relay is unavailable.
		cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
		defer cancel()
		_, _ = s.db.ExecContext(cleanup, `UPDATE password_recoveries SET expires_at=now() WHERE owner=$1 AND nonce=$2`, owner, nonce)
		return err
	}
	return nil
}

func (s *Service) issue(ctx context.Context, email string) (owner, nonce, code string, err error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return "", "", "", err
	}
	defer tx.Rollback()
	var password string
	err = tx.QueryRowContext(ctx, `SELECT id,password FROM users WHERE lower(email)=$1 FOR NO KEY UPDATE`, email).Scan(&owner, &password)
	if errors.Is(err, sql.ErrNoRows) {
		return "", "", "", nil
	}
	if err != nil {
		return "", "", "", err
	}
	number, err := rand.Int(rand.Reader, big.NewInt(100_000_000))
	if err != nil {
		return "", "", "", err
	}
	nonce, code = uuid.NewString(), fmt.Sprintf("%08d", number)
	result, err := tx.ExecContext(ctx, `INSERT INTO password_recoveries(owner,nonce,code_digest,credential_digest,issued_at,expires_at,attempts,window_start,sent)
		VALUES($1,$2,$3,$4,now(),now()+$5*interval '1 second',0,now(),1)
		ON CONFLICT (owner) DO UPDATE SET nonce=excluded.nonce,code_digest=excluded.code_digest,credential_digest=excluded.credential_digest,
		issued_at=now(),expires_at=excluded.expires_at,attempts=0,
		window_start=CASE WHEN password_recoveries.window_start <= now()-interval '1 hour' THEN now() ELSE password_recoveries.window_start END,
		sent=CASE WHEN password_recoveries.window_start <= now()-interval '1 hour' THEN 1 ELSE password_recoveries.sent+1 END
		WHERE password_recoveries.issued_at<=now()-interval '1 minute'
		AND (password_recoveries.window_start<=now()-interval '1 hour' OR password_recoveries.sent<4)`,
		owner, nonce, s.digest("code", owner, nonce, code), s.digest("credential", owner, password), int(codeLifetime.Seconds()))
	if err != nil {
		return "", "", "", err
	}
	if changed, _ := result.RowsAffected(); changed != 1 {
		return "", "", "", nil
	}
	if err := tx.Commit(); err != nil {
		return "", "", "", err
	}
	return owner, nonce, code, nil
}

func (s *Service) Confirm(ctx context.Context, email, code, newPassword string) (string, error) {
	email, err := users.NormalizeEmail(email)
	if err != nil || !validCode(code) {
		return "", ErrCode
	}
	if err := auth.CheckPasswordLength(newPassword); err != nil {
		return "", err
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	var owner, nonce, password string
	var expectedCode, credential []byte
	err = tx.QueryRowContext(ctx, `SELECT u.id,u.password,r.nonce,r.code_digest,r.credential_digest
		FROM users u JOIN password_recoveries r ON r.owner=u.id
		WHERE lower(u.email)=$1 AND r.expires_at>now() AND r.attempts<5 FOR NO KEY UPDATE OF u`, email).
		Scan(&owner, &password, &nonce, &expectedCode, &credential)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrCode
	}
	if err != nil {
		return "", err
	}
	if !hmac.Equal(s.digest("credential", owner, password), credential) || !hmac.Equal(s.digest("code", owner, nonce, code), expectedCode) {
		if _, err := tx.ExecContext(ctx, `UPDATE password_recoveries SET attempts=attempts+1 WHERE owner=$1 AND nonce=$2 AND attempts<5`, owner, nonce); err != nil {
			return "", err
		}
		if err := tx.Commit(); err != nil {
			return "", err
		}
		return "", ErrCode
	}
	hash, err := auth.Hash(newPassword)
	if err != nil {
		return "", err
	}
	removed, err := tx.ExecContext(ctx, `DELETE FROM password_recoveries WHERE owner=$1 AND nonce=$2 AND attempts<5 AND expires_at>clock_timestamp()`, owner, nonce)
	if err != nil {
		return "", err
	}
	if changed, _ := removed.RowsAffected(); changed != 1 {
		return "", ErrCode
	}
	if _, err := tx.ExecContext(ctx, `UPDATE users SET password=$2 WHERE id=$1`, owner, hash); err != nil {
		return "", err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM sessions WHERE owner=$1`, owner); err != nil {
		return "", err
	}
	if err := tx.Commit(); err != nil {
		return "", err
	}
	return owner, nil
}

func validCode(code string) bool {
	return len(code) == codeLength && strings.IndexFunc(code, func(r rune) bool { return r < '0' || r > '9' }) == -1
}
