package localai

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"noted/internal/postgresdb"
)

type Config struct {
	Enabled   bool
	Admins    string
	Endpoints string
	Key       string
}

type Change struct {
	Settings
	APIKey *string `json:"apiKey,omitempty"`
}

type Service struct {
	db     *sql.DB
	policy *Policy
	admins map[string]bool
	sealer cipher.AEAD

	mu     sync.Mutex
	active map[providerKey]int
	total  int
}

type providerKey struct{ owner, id string }

func NewService(db *sql.DB, config Config) (*Service, error) {
	if !config.Enabled {
		return nil, nil
	}
	policy, err := NewPolicy(config.Endpoints)
	if err != nil || len(policy.approved) == 0 {
		return nil, ErrDestination
	}
	key, err := base64.StdEncoding.DecodeString(strings.TrimSpace(config.Key))
	if err != nil || len(key) != 32 {
		return nil, ErrCredentials
	}
	defer clear(key)
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, ErrCredentials
	}
	sealer, err := cipher.NewGCMWithRandomNonce(block)
	if err != nil {
		return nil, ErrCredentials
	}
	admins := make(map[string]bool)
	for email := range strings.SplitSeq(config.Admins, ",") {
		email = strings.ToLower(strings.TrimSpace(email))
		if email != "" && len(email) <= 254 && strings.Contains(email, "@") && validText(email, 254) {
			admins[email] = true
		}
	}
	if len(admins) == 0 || len(admins) > 32 {
		return nil, ErrInvalid
	}
	return &Service{db: db, policy: policy, admins: admins, sealer: sealer, active: make(map[providerKey]int)}, nil
}

func (s *Service) CanManage(email string) bool {
	return s != nil && s.admins[strings.ToLower(email)]
}

func (s *Service) Endpoints() []string {
	endpoints := make([]string, 0, len(s.policy.approved))
	for endpoint := range s.policy.approved {
		endpoints = append(endpoints, endpoint)
	}
	sort.Strings(endpoints)
	return endpoints
}

func aad(owner, id, endpoint string) []byte {
	return []byte("noted:local-provider:v1\x00" + owner + "\x00" + id + "\x00" + endpoint)
}

func (s *Service) List(ctx context.Context, owner string) ([]Provider, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT id,settings,credential IS NOT NULL,updated_at FROM local_providers
		WHERE owner=$1 ORDER BY settings->>'name',id`, owner)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := []Provider{}
	for rows.Next() {
		var provider Provider
		var raw []byte
		var updated time.Time
		if err := rows.Scan(&provider.ID, &raw, &provider.CredentialConfigured, &updated); err != nil {
			return nil, err
		}
		if err := json.Unmarshal(raw, &provider.Settings); err != nil {
			return nil, ErrResponse
		}
		provider.UpdatedAt = updated.UnixMilli()
		result = append(result, provider)
	}
	return result, rows.Err()
}

func (s *Service) Save(ctx context.Context, owner, id string, input Change) (Provider, error) {
	settings, err := input.Settings.validate(s.policy)
	if err != nil {
		return Provider{}, err
	}
	if input.APIKey != nil && (!validText(*input.APIKey, 2048) || strings.ContainsAny(*input.APIKey, "\t ")) {
		return Provider{}, ErrInvalid
	}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return Provider{}, err
	}
	defer tx.Rollback()
	if err := postgresdb.LockOwner(ctx, tx, owner); err != nil {
		return Provider{}, err
	}
	var credential []byte
	if id == "" {
		var count int
		if err := tx.QueryRowContext(ctx, "SELECT count(*) FROM local_providers WHERE owner=$1", owner).Scan(&count); err != nil {
			return Provider{}, err
		}
		if count >= 12 {
			return Provider{}, ErrInvalid
		}
		id = uuid.NewString()
	} else {
		var endpoint string
		err := tx.QueryRowContext(ctx, `SELECT settings->>'endpoint', credential FROM local_providers
			WHERE owner=$1 AND id=$2 FOR UPDATE`, owner, id).Scan(&endpoint, &credential)
		if errors.Is(err, sql.ErrNoRows) {
			return Provider{}, ErrMissing
		}
		if err != nil {
			return Provider{}, err
		}
		if credential != nil && endpoint != settings.Endpoint && input.APIKey == nil {
			return Provider{}, ErrCredentials
		}
	}
	if input.APIKey != nil {
		credential = nil
		if *input.APIKey != "" {
			secret := []byte(*input.APIKey)
			credential = s.sealer.Seal(nil, nil, secret, aad(owner, id, settings.Endpoint))
			clear(secret)
		}
	}
	data, err := json.Marshal(settings)
	if err != nil {
		return Provider{}, ErrInvalid
	}
	var updated time.Time
	err = tx.QueryRowContext(ctx, `INSERT INTO local_providers(owner,id,settings,credential) VALUES($1,$2,$3,$4)
		ON CONFLICT (owner,id) DO UPDATE SET settings=excluded.settings,credential=excluded.credential,updated_at=now()
		RETURNING updated_at`, owner, id, string(data), credential).Scan(&updated)
	if err != nil {
		return Provider{}, err
	}
	if err := tx.Commit(); err != nil {
		return Provider{}, err
	}
	return Provider{ID: id, Settings: settings, CredentialConfigured: credential != nil, UpdatedAt: updated.UnixMilli()}, nil
}

func (s *Service) Delete(ctx context.Context, owner, id string) error {
	result, err := s.db.ExecContext(ctx, "DELETE FROM local_providers WHERE owner=$1 AND id=$2", owner, id)
	if err != nil {
		return err
	}
	count, err := result.RowsAffected()
	if err == nil && count == 0 {
		return ErrMissing
	}
	return err
}

func (s *Service) acquire(owner, id string, settings Settings) (func(), error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	key := providerKey{owner, id}
	if s.total >= 16 || s.active[key] >= settings.Concurrency {
		return nil, ErrBusy
	}
	s.total++
	s.active[key]++
	return func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		s.total--
		s.active[key]--
		if s.active[key] == 0 {
			delete(s.active, key)
		}
	}, nil
}

func (s *Service) adapter(ctx context.Context, owner, id string) (Adapter, Settings, func(), error) {
	var data, credential []byte
	err := s.db.QueryRowContext(ctx, "SELECT settings,credential FROM local_providers WHERE owner=$1 AND id=$2", owner, id).Scan(&data, &credential)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, Settings{}, nil, ErrMissing
	}
	if err != nil {
		return nil, Settings{}, nil, err
	}
	var settings Settings
	if err := json.Unmarshal(data, &settings); err != nil {
		return nil, Settings{}, nil, ErrResponse
	}
	settings, err = settings.validate(s.policy)
	if err != nil {
		return nil, Settings{}, nil, err
	}
	target, err := s.policy.approvedOrigin(settings.Endpoint)
	if err != nil {
		return nil, Settings{}, nil, err
	}
	var token string
	if credential != nil {
		plain, err := s.sealer.Open(nil, nil, credential, aad(owner, id, settings.Endpoint))
		if err != nil {
			return nil, Settings{}, nil, ErrCredentials
		}
		token = string(plain)
		clear(plain)
	}
	release, err := s.acquire(owner, id, settings)
	if err != nil {
		return nil, Settings{}, nil, err
	}
	connection := connection{settings: settings, origin: target.origin, client: s.policy.client(target), token: token}
	if settings.Kind == Ollama {
		return ollama{connection}, settings, release, nil
	}
	return compatible{connection}, settings, release, nil
}

func (s *Service) Health(ctx context.Context, owner, id string) (Health, error) {
	start := time.Now()
	adapter, settings, release, err := s.adapter(ctx, owner, id)
	if err != nil {
		return Health{}, err
	}
	defer release()
	ctx, cancel := timeLimit(ctx, settings)
	defer cancel()
	models, err := adapter.Models(ctx)
	if err != nil {
		return Health{}, err
	}
	result := Health{Models: models, LatencyMS: float64(time.Since(start)) / float64(time.Millisecond)}
	for _, model := range models {
		if model.ID == settings.ChatModel && (model.Capability == "chat" || model.Capability == "both" || model.Capability == "unknown") {
			result.ChatModelAvailable = true
		}
		if model.ID == settings.EmbeddingModel && (model.Capability == "embedding" || model.Capability == "both" || model.Capability == "unknown") {
			result.EmbeddingModelAvailable = true
		}
	}
	return result, nil
}

func (s *Service) Chat(ctx context.Context, owner, id string, messages []Message, emit func(string) error) (ChatResult, error) {
	adapter, settings, release, err := s.adapter(ctx, owner, id)
	if err != nil {
		return ChatResult{}, err
	}
	defer release()
	if err := validateMessages(settings, messages); err != nil {
		return ChatResult{}, err
	}
	ctx, cancel := timeLimit(ctx, settings)
	defer cancel()
	return adapter.Chat(ctx, messages, emit)
}

func (s *Service) Embed(ctx context.Context, owner, id string, input []string) ([][]float32, error) {
	return s.embed(ctx, owner, id, input, nil)
}

// EmbedFor keeps a durable job bound to the provider settings it started with.
func (s *Service) EmbedFor(ctx context.Context, owner, id string, expected Settings, input []string) ([][]float32, error) {
	return s.embed(ctx, owner, id, input, &expected)
}

func (s *Service) embed(ctx context.Context, owner, id string, input []string, expected *Settings) ([][]float32, error) {
	if len(input) == 0 || len(input) > MaxBatch {
		return nil, ErrInvalid
	}
	var total int
	for _, text := range input {
		if text == "" || len(text) > 64<<10 || strings.ContainsRune(text, 0) {
			return nil, ErrInvalid
		}
		total += len(text)
	}
	if total > 256<<10 {
		return nil, ErrInvalid
	}
	adapter, settings, release, err := s.adapter(ctx, owner, id)
	if err != nil {
		return nil, err
	}
	defer release()
	if settings.EmbeddingModel == "" || expected != nil && (settings.EmbeddingModel != expected.EmbeddingModel ||
		settings.Endpoint != expected.Endpoint || settings.Kind != expected.Kind) {
		return nil, ErrModel
	}
	for _, text := range input {
		if (len(text)+2)/3 > settings.ContextWindow {
			return nil, ErrInvalid
		}
	}
	ctx, cancel := timeLimit(ctx, settings)
	defer cancel()
	return adapter.Embed(ctx, input)
}
