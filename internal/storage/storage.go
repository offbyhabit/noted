package storage

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"time"

	"github.com/google/uuid"
	"gorm.io/gorm/clause"
	"noted/internal/postgresdb"
)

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
	DB      *postgresdb.Database
	Domains map[string]Domain
}
type Queryer interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}

var ErrInvalid = errors.New("invalid input")
var ErrMissing = errors.New("record not found")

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
	if !ValidID(id) {
		return ErrMissing
	}
	var ok bool
	if err := q.QueryRowContext(ctx, "SELECT EXISTS(SELECT 1 FROM "+table+" WHERE owner=$1 AND id=$2)", owner, id).Scan(&ok); err != nil {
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
	err := q.QueryRowContext(ctx, "SELECT revision,data,updated_at FROM "+domain.Table+" WHERE owner=$1 AND id=$2", owner, id).Scan(&result.Revision, &result.Data, &result.UpdatedAt)
	if !errors.Is(err, sql.ErrNoRows) {
		return result, err
	}
	err = q.QueryRowContext(ctx, "SELECT revision,updated_at FROM tombstones WHERE owner=$1 AND kind=$2 AND id=$3", owner, kind, id).Scan(&result.Revision, &result.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return result, ErrMissing
	}
	result.Deleted = true
	return result, err
}

// recordRow is the relational representation shared by the workspace collections.
type recordRow struct {
	Owner     string `gorm:"primaryKey"`
	ID        string `gorm:"primaryKey"`
	Revision  int64
	Data      json.RawMessage `gorm:"serializer:json;type:jsonb"`
	UpdatedAt int64           `gorm:"autoUpdateTime:false"`
}

func (s Store) List(ctx context.Context, owner, kind, after string, limit int) ([]Record, error) {
	domain, ok := s.Domains[kind]
	if !ok || (after != "" && !ValidRecordID(kind, after)) {
		return nil, ErrInvalid
	}
	query := s.DB.ORM.WithContext(ctx).Table(domain.Table).Where("owner = ?", owner)
	if after != "" {
		query = query.Where("id > ?", after)
	}
	rows := []recordRow{}
	if err := query.Order("id").Limit(limit).Find(&rows).Error; err != nil {
		return nil, err
	}
	records := make([]Record, 0, len(rows))
	for _, row := range rows {
		records = append(records, Record{Kind: kind, ID: row.ID, Revision: row.Revision, UpdatedAt: row.UpdatedAt, Data: row.Data})
	}
	return records, nil
}

func saveRecord(tx *postgresdb.Transaction, table, owner string, next Record, base int64) (bool, error) {
	row := recordRow{Owner: owner, ID: next.ID, Revision: next.Revision, Data: next.Data, UpdatedAt: next.UpdatedAt}
	query := tx.ORM.Table(table)
	if base == 0 {
		result := query.Clauses(clause.OnConflict{DoNothing: true}).Create(&row)
		return result.RowsAffected == 1, result.Error
	}
	result := query.Where("owner = ? AND id = ? AND revision = ?", owner, next.ID, base).Updates(&row)
	return result.RowsAffected == 1, result.Error
}

func (s Store) Apply(ctx context.Context, tx *postgresdb.Transaction, owner string, m Mutation) (Record, bool, error) {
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
			if err = domain.BeforeDelete(ctx, tx.Tx, owner, current); err != nil {
				return current, false, err
			}
		}
		if _, err = tx.ExecContext(ctx, "DELETE FROM "+domain.Table+" WHERE owner=$1 AND id=$2", owner, m.RecordID); err != nil {
			return current, false, err
		}
		_, err = tx.ExecContext(ctx, "INSERT INTO tombstones(owner,kind,id,revision,updated_at) VALUES ($1,$2,$3,$4,$5)", owner, m.Kind, m.RecordID, next.Revision, next.UpdatedAt)
	} else {
		next.Data, err = domain.Normalize(m.Data)
		if err != nil {
			return current, false, err
		}
		if domain.Validate != nil {
			if err = domain.Validate(ctx, tx.Tx, owner, m.RecordID, next.Data); err != nil {
				return current, false, err
			}
		}
		applied, writeErr := saveRecord(tx, domain.Table, owner, next, m.Base)
		if writeErr != nil {
			return current, false, writeErr
		}
		if !applied {
			current, err = s.Get(ctx, tx, owner, m.Kind, m.RecordID)
			return current, true, err
		}
		if domain.AfterSave != nil {
			err = domain.AfterSave(ctx, tx.Tx, owner, next)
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
		if _, err = tx.ExecContext(ctx, `UPDATE change_log SET record=$1 WHERE owner=$2 AND record->>'kind'=$3 AND record->>'id'=$4`, string(encoded), owner, next.Kind, next.ID); err != nil {
			return current, false, err
		}
		if _, err = tx.ExecContext(ctx, `UPDATE processed_mutations SET result=jsonb_set(result,'{record}',$1::jsonb) WHERE owner=$2 AND result #>> '{record,kind}'=$3 AND result #>> '{record,id}'=$4`, string(encoded), owner, next.Kind, next.ID); err != nil {
			return current, false, err
		}
	}
	var sequence int64
	err = tx.QueryRowContext(ctx, `INSERT INTO sync_counters(owner,last_sequence) VALUES ($1,1)
		ON CONFLICT(owner) DO UPDATE SET last_sequence=sync_counters.last_sequence+1
		RETURNING last_sequence`, owner).Scan(&sequence)
	if err != nil {
		return current, false, err
	}
	_, err = tx.ExecContext(ctx, "INSERT INTO change_log(owner,sequence,record) VALUES ($1,$2,$3)", owner, sequence, string(encoded))
	return next, false, err
}
