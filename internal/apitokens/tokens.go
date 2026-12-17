package apitokens

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"log/slog"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"noted/internal/postgresdb"
	"noted/internal/retrieval"
	"noted/internal/storage"
)

const (
	Read        = "knowledge:read"
	Chat        = "ai:chat"
	Prefix      = "ntk_"
	PerMinute   = 60
	MaxActive   = 40
	maxRecorded = 200
)

var (
	ErrInvalid = errors.New("invalid API token or permissions")
	ErrMissing = errors.New("API token not found")
	ErrLimit   = errors.New("API token limit reached")
)

type Request struct {
	Name        string          `json:"name"`
	Scopes      []string        `json:"scopes"`
	Grants      retrieval.Scope `json:"grants"`
	ExpiresDays int             `json:"expiresDays"`
}

type Token struct {
	ID        string          `json:"id"`
	Name      string          `json:"name"`
	Scopes    []string        `json:"scopes"`
	Grants    retrieval.Scope `json:"grants"`
	CreatedAt int64           `json:"createdAt"`
	ExpiresAt int64           `json:"expiresAt"`
	RevokedAt int64           `json:"revokedAt,omitempty"`
	LastUsed  int64           `json:"lastUsedAt,omitempty"`
}

type Identity struct {
	Token
	Owner string
	Email string
}

type Service struct {
	db      *sql.DB
	graphs  bool
	log     *slog.Logger
	mu      sync.Mutex
	windows map[string]window
}

type window struct {
	until time.Time
	count int
}

func New(db *sql.DB, graphs bool, log *slog.Logger) *Service {
	return &Service{db: db, graphs: graphs, log: log, windows: make(map[string]window)}
}

func (s *Service) Create(ctx context.Context, owner string, request Request, canChat bool) (Token, string, error) {
	request.Name = strings.TrimSpace(request.Name)
	read, chat := slices.Contains(request.Scopes, Read), slices.Contains(request.Scopes, Chat)
	if request.Name == "" || len(request.Name) > 100 || strings.ContainsAny(request.Name, "\x00\r\n") ||
		request.ExpiresDays < 1 || request.ExpiresDays > 365 || !read && !chat || chat && !canChat ||
		len(request.Scopes) != len(scopeNames(read, chat)) || !read && suppliedGrants(request.Grants) {
		return Token{}, "", ErrInvalid
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Token{}, "", err
	}
	defer tx.Rollback()
	if err := postgresdb.LockOwner(ctx, tx, owner); err != nil {
		return Token{}, "", err
	}
	if read {
		if err := retrieval.ValidateGrants(ctx, tx, owner, request.Grants, s.graphs); err != nil {
			return Token{}, "", err
		}
	}
	var count int
	if err := tx.QueryRowContext(ctx, `SELECT count(*) FROM knowledge_api_tokens WHERE owner=$1 AND revoked_at IS NULL AND expires_at>now()`, owner).Scan(&count); err != nil {
		return Token{}, "", err
	}
	if count >= MaxActive {
		return Token{}, "", ErrLimit
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM knowledge_api_tokens WHERE owner=$1 AND id IN (
		SELECT id FROM knowledge_api_tokens WHERE owner=$1 AND (revoked_at IS NOT NULL OR expires_at<=now())
		ORDER BY created_at DESC,id OFFSET $2)`, owner, maxRecorded-MaxActive); err != nil {
		return Token{}, "", err
	}
	key := make([]byte, 32)
	if _, err := rand.Read(key); err != nil {
		return Token{}, "", err
	}
	plaintext := Prefix + base64.RawURLEncoding.EncodeToString(key)
	clear(key)
	digest := sha256.Sum256([]byte(plaintext))
	grants, err := json.Marshal(request.Grants)
	if err != nil {
		return Token{}, "", err
	}
	entry, err := scanToken(tx.QueryRowContext(ctx, `INSERT INTO knowledge_api_tokens
		(owner,id,name,digest,knowledge_read,ai_chat,grants,expires_at)
		VALUES($1,$2,$3,$4,$5,$6,$7,now()+$8*interval '1 day') RETURNING `+tokenColumns,
		owner, uuid.NewString(), request.Name, digest[:], read, chat, string(grants), request.ExpiresDays))
	if err != nil {
		return Token{}, "", err
	}
	if err := tx.Commit(); err != nil {
		return Token{}, "", err
	}
	s.audit("created", owner, entry.ID)
	return entry, plaintext, nil
}

func suppliedGrants(grant retrieval.Scope) bool {
	return len(grant.Graphs)+len(grant.Notes)+len(grant.Folders) > 0 || grant.Tag != ""
}

func scopeNames(read, chat bool) []string {
	scopes := []string{}
	if read {
		scopes = append(scopes, Read)
	}
	if chat {
		scopes = append(scopes, Chat)
	}
	return scopes
}

const tokenColumns = `id,name,knowledge_read,ai_chat,grants,created_at,expires_at,revoked_at,last_used_at`

type row interface{ Scan(...any) error }

func scanToken(q row, more ...any) (Token, error) {
	var token Token
	var read, chat bool
	var created, expires time.Time
	var revoked, used sql.NullTime
	var grants []byte
	columns := []any{&token.ID, &token.Name, &read, &chat, &grants, &created, &expires, &revoked, &used}
	if err := q.Scan(append(columns, more...)...); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return Token{}, ErrMissing
		}
		return Token{}, err
	}
	if err := json.Unmarshal(grants, &token.Grants); err != nil {
		return Token{}, err
	}
	token.CreatedAt, token.ExpiresAt = created.UnixMilli(), expires.UnixMilli()
	if revoked.Valid {
		token.RevokedAt = revoked.Time.UnixMilli()
	}
	if used.Valid {
		token.LastUsed = used.Time.UnixMilli()
	}
	token.Scopes = scopeNames(read, chat)
	return token, nil
}

type queryer interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}

func (s *Service) List(ctx context.Context, owner string) ([]Token, error) {
	return Export(ctx, s.db, owner)
}

func Export(ctx context.Context, db queryer, owner string) ([]Token, error) {
	rows, err := db.QueryContext(ctx, `SELECT `+tokenColumns+` FROM knowledge_api_tokens WHERE owner=$1 ORDER BY created_at DESC,id`, owner)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	tokens := []Token{}
	for rows.Next() {
		item, err := scanToken(rows)
		if err != nil {
			return nil, err
		}
		tokens = append(tokens, item)
	}
	return tokens, rows.Err()
}

func (s *Service) Revoke(ctx context.Context, owner, id string) error {
	if !storage.ValidID(id) {
		return ErrMissing
	}
	result, err := s.db.ExecContext(ctx, `UPDATE knowledge_api_tokens SET revoked_at=coalesce(revoked_at,now()) WHERE owner=$1 AND id=$2`, owner, id)
	if err != nil {
		return err
	}
	if count, _ := result.RowsAffected(); count != 1 {
		return ErrMissing
	}
	s.audit("revoked", owner, id)
	return nil
}

func (s *Service) Authenticate(ctx context.Context, authorization string) (Identity, error) {
	scheme, secret, found := strings.Cut(authorization, " ")
	if !found || !strings.EqualFold(scheme, "Bearer") || len(secret) != len(Prefix)+43 || !strings.HasPrefix(secret, Prefix) {
		return Identity{}, ErrMissing
	}
	if _, err := base64.RawURLEncoding.Strict().DecodeString(secret[len(Prefix):]); err != nil {
		return Identity{}, ErrMissing
	}
	digest := sha256.Sum256([]byte(secret))
	var i Identity
	entry, err := scanToken(s.db.QueryRowContext(ctx, `SELECT t.id,t.name,t.knowledge_read,t.ai_chat,t.grants,t.created_at,t.expires_at,t.revoked_at,t.last_used_at,t.owner,u.email
		FROM knowledge_api_tokens t JOIN users u ON u.id=t.owner WHERE t.digest=$1 AND t.revoked_at IS NULL AND t.expires_at>now()`, digest[:]), &i.Owner, &i.Email)
	i.Token = entry
	return i, err
}

func (s *Service) Touch(ctx context.Context, i Identity) error {
	if i.LastUsed > time.Now().Add(-30*time.Second).UnixMilli() {
		return nil
	}
	_, err := s.db.ExecContext(ctx, `UPDATE knowledge_api_tokens SET last_used_at=now() WHERE owner=$1 AND id=$2
		AND revoked_at IS NULL AND expires_at>now() AND (last_used_at IS NULL OR last_used_at<now()-interval '30 seconds')`, i.Owner, i.ID)
	return err
}

func (s *Service) Active(ctx context.Context, i Identity) (bool, error) {
	var active bool
	err := s.db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM knowledge_api_tokens WHERE owner=$1 AND id=$2 AND revoked_at IS NULL AND expires_at>now())`,
		i.Owner, i.ID).Scan(&active)
	return active, err
}

func (s *Service) Allow(i Identity) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now()
	for id, entry := range s.windows {
		if !now.Before(entry.until) {
			delete(s.windows, id)
		}
	}
	entry, exists := s.windows[i.ID]
	if !exists {
		if len(s.windows) >= 3000 {
			return false
		}
		entry.until = now.Add(time.Minute)
	}
	if entry.count > PerMinute {
		return false
	}
	entry.count++
	s.windows[i.ID] = entry
	if entry.count > PerMinute {
		s.audit("rate limited", i.Owner, i.ID)
		return false
	}
	return true
}

func (s *Service) audit(event, owner, id string) {
	if s.log != nil {
		s.log.Info("knowledge API token "+event, "account", owner, "token_id", id)
	}
}
