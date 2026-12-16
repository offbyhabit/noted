package indexing

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"log/slog"
	"sync"

	"github.com/google/uuid"

	"noted/internal/localai"
	"noted/internal/postgresdb"
	"noted/internal/search"
	"noted/internal/storage"
)

var (
	ErrConfiguration = errors.New("indexing profile configuration is invalid")
	ErrNoProfile     = errors.New("no embedding profile is configured")
	ErrStaleJob      = errors.New("indexing job is no longer current")
)

type Embedder interface {
	EmbedFor(context.Context, string, string, localai.Settings, []string) ([][]float32, error)
}

type Configuration struct {
	Provider string `json:"providerId"`
	Bytes    int    `json:"chunkBytes"`
	Overlap  int    `json:"overlapBytes"`
}

type Profile struct {
	Configuration
	Model      string `json:"model"`
	Active     bool   `json:"active"`
	Dimensions int    `json:"dimensions"`

	generation string
	version    int64
}

type Progress struct {
	Profile *Profile       `json:"profile"`
	Jobs    map[string]int `json:"jobs"`
	Vectors int            `json:"vectors"`
	Memory  int64          `json:"memoryBytes"`
	Limit   int64          `json:"memoryLimitBytes"`
	Index   string         `json:"indexStatus"`
	Failure string         `json:"lastFailure,omitempty"`
}

type Service struct {
	db       *sql.DB
	embedder Embedder
	log      *slog.Logger
	memory   int64

	runningMu sync.Mutex
	running   map[string]map[string]runningJob

	indexMu sync.Mutex
	indexes map[string]*resident
}

type runningJob struct {
	generation string
	cancel     context.CancelFunc
}

type resident struct {
	generation string
	version    int64
	vectors    *search.ExactVectors
	touched    int64
}

func New(db *sql.DB, embedder Embedder, log *slog.Logger, memory int64) *Service {
	if memory <= 0 {
		memory = 64 << 20
	}
	return &Service{db: db, embedder: embedder, log: log, memory: memory,
		running: make(map[string]map[string]runningJob), indexes: make(map[string]*resident)}
}

type reader interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}

func readProfile(ctx context.Context, db reader, owner string) (Profile, error) {
	var profile Profile
	err := db.QueryRowContext(ctx, `SELECT provider,model,generation,coalesce(dimensions,0),active,chunk_bytes,overlap_bytes,index_version
		FROM embedding_profiles WHERE owner=$1`, owner).Scan(&profile.Provider, &profile.Model, &profile.generation, &profile.Dimensions,
		&profile.Active, &profile.Bytes, &profile.Overlap, &profile.version)
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNoProfile
	}
	return profile, err
}

func selectedProvider(ctx context.Context, db reader, owner, id string) (localai.Settings, error) {
	var raw []byte
	if err := db.QueryRowContext(ctx, "SELECT settings FROM local_providers WHERE owner=$1 AND id=$2", owner, id).Scan(&raw); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return localai.Settings{}, ErrConfiguration
		}
		return localai.Settings{}, err
	}
	var settings localai.Settings
	if err := json.Unmarshal(raw, &settings); err != nil || settings.EmbeddingModel == "" {
		return localai.Settings{}, ErrConfiguration
	}
	return settings, nil
}

func (s *Service) Configure(ctx context.Context, owner string, input Configuration) error {
	return s.configure(ctx, owner, &input)
}

func (s *Service) configure(ctx context.Context, owner string, input *Configuration) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := postgresdb.LockOwner(ctx, tx, owner); err != nil {
		return err
	}
	previous, err := readProfile(ctx, tx, owner)
	if err != nil && !errors.Is(err, ErrNoProfile) {
		return err
	}
	if input == nil {
		if err != nil {
			return err
		}
		input = &previous.Configuration
	}
	if !storage.ValidID(input.Provider) || input.Bytes < 256 || input.Bytes > 32768 || input.Overlap < 0 || input.Overlap > input.Bytes/3 {
		return ErrConfiguration
	}
	settings, err := selectedProvider(ctx, tx, owner, input.Provider)
	if err != nil {
		return err
	}
	if input.Bytes > settings.ContextWindow*3 {
		return ErrConfiguration
	}
	if _, err := tx.ExecContext(ctx, "DELETE FROM embedding_jobs WHERE owner=$1", owner); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO embedding_profiles(owner,provider,model,generation,active,chunk_bytes,overlap_bytes)
		VALUES($1,$2,$3,$4,true,$5,$6) ON CONFLICT(owner) DO UPDATE SET
		provider=excluded.provider,model=excluded.model,generation=excluded.generation,active=true,dimensions=NULL,
		chunk_bytes=excluded.chunk_bytes,overlap_bytes=excluded.overlap_bytes,
		index_version=embedding_profiles.index_version+1,updated_at=now()`,
		owner, input.Provider, settings.EmbeddingModel, uuid.NewString(), input.Bytes, input.Overlap); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, "SELECT noted_seed_embedding_jobs($1)", owner); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	s.stopGeneration(owner, previous.generation)
	return nil
}

func (s *Service) Rebuild(ctx context.Context, owner string) error {
	return s.configure(ctx, owner, nil)
}

func (s *Service) Cancel(ctx context.Context, owner string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := postgresdb.LockOwner(ctx, tx, owner); err != nil {
		return err
	}
	profile, err := readProfile(ctx, tx, owner)
	if err != nil {
		return err
	}
	result, err := tx.ExecContext(ctx, `UPDATE embedding_profiles SET active=false,index_version=index_version+1,updated_at=now() WHERE owner=$1`, owner)
	if err != nil {
		return err
	}
	count, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if count == 0 {
		return ErrNoProfile
	}
	if _, err := tx.ExecContext(ctx, `UPDATE embedding_jobs SET state='cancelled',lease=NULL,lease_until=NULL,updated_at=now()
		WHERE owner=$1 AND state IN ('queued','running')`, owner); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	s.stopGeneration(owner, profile.generation)
	return nil
}

func (s *Service) stopGeneration(owner, generation string) {
	s.runningMu.Lock()
	defer s.runningMu.Unlock()
	for _, job := range s.running[owner] {
		if job.generation == generation {
			job.cancel()
		}
	}
}
