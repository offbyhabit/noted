package storage

import (
	"bytes"
	"context"
	"database/sql"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"path/filepath"
	"time"

	"github.com/google/uuid"
	_ "modernc.org/sqlite"
)

//go:embed migrations/*.sql
var migrations embed.FS

func Open(ctx context.Context, path string) (*sql.DB, error) {
	absolute, err := filepath.Abs(path)
	if err != nil {
		return nil, err
	}
	dsn := url.URL{Scheme: "file", Path: absolute, RawQuery: "_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=secure_delete(ON)"}
	db, err := sql.Open("sqlite", dsn.String())
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	if err = migrate(ctx, db); err != nil {
		db.Close()
		return nil, err
	}
	return db, nil
}

func migrate(ctx context.Context, db *sql.DB) error {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err = tx.ExecContext(ctx, "CREATE TABLE IF NOT EXISTS migrations(name TEXT PRIMARY KEY)"); err != nil {
		return err
	}
	files, err := migrations.ReadDir("migrations")
	if err != nil {
		return err
	}
	for _, file := range files {
		var applied bool
		if err = tx.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM migrations WHERE name=?)", file.Name()).Scan(&applied); err != nil {
			return err
		}
		if applied {
			continue
		}
		body, err := migrations.ReadFile("migrations/" + file.Name())
		if err != nil {
			return err
		}
		if _, err = tx.ExecContext(ctx, string(body)); err != nil {
			return fmt.Errorf("migration %s: %w", file.Name(), err)
		}
		if _, err = tx.ExecContext(ctx, "INSERT INTO migrations VALUES (?)", file.Name()); err != nil {
			return err
		}
	}
	return tx.Commit()
}

type Record struct {
	Kind      string          `json:"kind"`
	ID        string          `json:"id"`
	Revision  int64           `json:"revision"`
	UpdatedAt int64           `json:"updatedAt"`
	Deleted   bool            `json:"deleted,omitempty"`
	Data      json.RawMessage `json:"data,omitempty"`
}
type Mutation struct {
	ID       string          `json:"id"`
	Kind     string          `json:"kind"`
	RecordID string          `json:"recordId"`
	Base     int64           `json:"base"`
	Delete   bool            `json:"delete,omitempty"`
	Data     json.RawMessage `json:"data,omitempty"`
}

type Domain struct {
	Table        string
	Normalize    func(json.RawMessage) (json.RawMessage, error)
	Validate     func(context.Context, *sql.Tx, string, string, json.RawMessage) error
	AfterSave    func(context.Context, *sql.Tx, string, Record) error
	BeforeDelete func(context.Context, *sql.Tx, string, Record) error
}

type Store struct {
	DB      *sql.DB
	Domains map[string]Domain
}
type Queryer interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}

var ErrInvalid = errors.New("invalid input")
var ErrMissing = errors.New("record not found")

// TruncateWAL attempts to clear old journal frames after a committed deletion.
func (s Store) TruncateWAL(ctx context.Context) {
	ctx, cancel := context.WithTimeout(ctx, time.Second)
	defer cancel()
	_, _ = s.DB.ExecContext(ctx, "PRAGMA wal_checkpoint(TRUNCATE)")
}

func Now() int64 { return time.Now().UnixMilli() }
func ValidID(id string) bool {
	parsed, err := uuid.Parse(id)
	return err == nil && parsed.Version() == 4 && parsed.String() == id
}
func ValidRecordID(kind, id string) bool {
	if kind == "settings" {
		return id == "appearance"
	}
	return ValidID(id)
}

func Decode[T any](raw json.RawMessage, result *T) error {
	reader := json.NewDecoder(bytes.NewReader(raw))
	reader.DisallowUnknownFields()
	if len(raw) == 0 || raw[0] != '{' || reader.Decode(result) != nil || reader.Decode(new(any)) != io.EOF {
		return ErrInvalid
	}
	return nil
}

func Exists(ctx context.Context, q Queryer, table, owner, id string) error {
	var ok bool
	if err := q.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM "+table+" WHERE owner=? AND id=?)", owner, id).Scan(&ok); err != nil {
		return err
	}
	if !ok {
		return ErrMissing
	}
	return nil
}

func (s Store) Get(ctx context.Context, q Queryer, owner, kind, id string) (Record, error) {
	result := Record{Kind: kind, ID: id}
	domain, ok := s.Domains[kind]
	if !ok || !ValidRecordID(kind, id) {
		return result, ErrInvalid
	}
	err := q.QueryRowContext(ctx, "SELECT revision,CAST(data AS BLOB),updated_at FROM "+domain.Table+" WHERE owner=? AND id=?", owner, id).Scan(&result.Revision, &result.Data, &result.UpdatedAt)
	if !errors.Is(err, sql.ErrNoRows) {
		return result, err
	}
	err = q.QueryRowContext(ctx, "SELECT revision,updated_at FROM tombstones WHERE owner=? AND kind=? AND id=?", owner, kind, id).Scan(&result.Revision, &result.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return result, ErrMissing
	}
	result.Deleted = true
	return result, err
}

func (s Store) List(ctx context.Context, owner, kind, after string, limit int) ([]Record, error) {
	domain, ok := s.Domains[kind]
	if !ok {
		return nil, ErrInvalid
	}
	rows, err := s.DB.QueryContext(ctx, "SELECT id,revision,CAST(data AS BLOB),updated_at FROM "+domain.Table+" WHERE owner=? AND id>? ORDER BY id LIMIT ?", owner, after, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	records := []Record{}
	for rows.Next() {
		record := Record{Kind: kind}
		if err = rows.Scan(&record.ID, &record.Revision, &record.Data, &record.UpdatedAt); err != nil {
			return nil, err
		}
		records = append(records, record)
	}
	return records, rows.Err()
}

func (s Store) Apply(ctx context.Context, tx *sql.Tx, owner string, m Mutation) (Record, bool, error) {
	current, err := s.Get(ctx, tx, owner, m.Kind, m.RecordID)
	if err != nil && !errors.Is(err, ErrMissing) {
		return Record{}, false, err
	}
	if current.Revision != m.Base || current.Deleted {
		return current, true, nil
	}
	if m.Delete && current.Revision == 0 {
		return current, false, ErrMissing
	}
	domain := s.Domains[m.Kind]
	next := Record{Kind: m.Kind, ID: m.RecordID, Revision: m.Base + 1, UpdatedAt: Now(), Deleted: m.Delete}
	if m.Delete {
		if domain.BeforeDelete != nil {
			if err = domain.BeforeDelete(ctx, tx, owner, current); err != nil {
				return current, false, err
			}
		}
		if _, err = tx.ExecContext(ctx, "DELETE FROM "+domain.Table+" WHERE owner=? AND id=?", owner, m.RecordID); err != nil {
			return current, false, err
		}
		_, err = tx.ExecContext(ctx, "INSERT INTO tombstones VALUES (?,?,?,?,?)", owner, m.Kind, m.RecordID, next.Revision, next.UpdatedAt)
	} else {
		next.Data, err = domain.Normalize(m.Data)
		if err != nil {
			return current, false, err
		}
		if domain.Validate != nil {
			if err = domain.Validate(ctx, tx, owner, m.RecordID, next.Data); err != nil {
				return current, false, err
			}
		}
		_, err = tx.ExecContext(ctx, "INSERT INTO "+domain.Table+" (owner,id,revision,data,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(owner,id) DO UPDATE SET revision=excluded.revision,data=excluded.data,updated_at=excluded.updated_at", owner, next.ID, next.Revision, string(next.Data), next.UpdatedAt)
		if err == nil && domain.AfterSave != nil {
			err = domain.AfterSave(ctx, tx, owner, next)
		}
	}
	if err != nil {
		return current, false, err
	}
	encoded, err := json.Marshal(next)
	if err != nil {
		return current, false, err
	}
	if next.Deleted {
		// Keep prior sequence numbers while removing the deleted payload from retained feeds.
		if _, err = tx.ExecContext(ctx, `UPDATE change_log SET record=? WHERE owner=? AND json_extract(record,'$.kind')=? AND json_extract(record,'$.id')=?`, string(encoded), owner, next.Kind, next.ID); err != nil {
			return current, false, err
		}
		if _, err = tx.ExecContext(ctx, `UPDATE processed_mutations SET result=json_set(result,'$.record',json(?)) WHERE owner=? AND json_extract(result,'$.record.kind')=? AND json_extract(result,'$.record.id')=?`, string(encoded), owner, next.Kind, next.ID); err != nil {
			return current, false, err
		}
	}
	_, err = tx.ExecContext(ctx, "INSERT INTO change_log(owner,record) VALUES (?,?)", owner, string(encoded))
	return next, false, err
}
