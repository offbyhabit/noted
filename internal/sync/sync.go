package sync

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"noted/internal/storage"
	"sync"
)

type Result struct {
	Status string         `json:"status"`
	Record storage.Record `json:"record"`
}
type Change struct {
	Sequence int64          `json:"sequence"`
	Record   storage.Record `json:"record"`
}
type Feed struct {
	Changes []Change `json:"changes"`
	Cursor  int64    `json:"cursor"`
	More    bool     `json:"more"`
}
type Engine struct {
	Store       storage.Store
	mu          sync.Mutex
	subscribers map[string]map[chan struct{}]struct{}
}

func (e *Engine) Push(ctx context.Context, owner, device string, m storage.Mutation) (Result, error) {
	if !storage.ValidID(device) || !storage.ValidID(m.ID) || m.Base < 0 || (m.Delete && len(m.Data) != 0) {
		return Result{}, storage.ErrInvalid
	}
	encoded, err := json.Marshal(m)
	if err != nil {
		return Result{}, err
	}
	fingerprint := sha256.Sum256(encoded)
	tx, err := e.Store.DB.BeginTx(ctx, nil)
	if err != nil {
		return Result{}, err
	}
	defer tx.Rollback()
	if _, err = tx.ExecContext(ctx, `INSERT INTO devices(owner,id,seen_at) VALUES(?,?,?) ON CONFLICT(owner,id) DO UPDATE SET seen_at=excluded.seen_at`, owner, device, storage.Now()); err != nil {
		return Result{}, err
	}
	var priorFingerprint, prior []byte
	err = tx.QueryRowContext(ctx, "SELECT fingerprint,result FROM processed_mutations WHERE owner=? AND device=? AND id=?", owner, device, m.ID).Scan(&priorFingerprint, &prior)
	if err == nil {
		if !bytes.Equal(priorFingerprint, fingerprint[:]) {
			return Result{}, storage.ErrInvalid
		}
		var result Result
		if err = json.Unmarshal(prior, &result); err != nil {
			return result, err
		}
		return result, tx.Commit()
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return Result{}, err
	}
	record, conflict, err := e.Store.Apply(ctx, tx, owner, m)
	if err != nil {
		return Result{}, err
	}
	result := Result{Status: "applied", Record: record}
	if conflict {
		result.Status = "conflict"
	}
	prior, err = json.Marshal(result)
	if err != nil {
		return Result{}, err
	}
	if _, err = tx.ExecContext(ctx, "INSERT INTO processed_mutations VALUES(?,?,?,?,?)", owner, device, m.ID, fingerprint[:], string(prior)); err != nil {
		return Result{}, err
	}
	if err = tx.Commit(); err != nil {
		return Result{}, err
	}
	if !conflict {
		if record.Kind == "notes" && record.Deleted {
			e.Store.TruncateWAL(ctx)
		}
		e.Notify(owner)
	}
	return result, nil
}
func (e *Engine) Pull(ctx context.Context, owner, device string, cursor int64) (Feed, error) {
	const limit = 25
	result := Feed{Changes: []Change{}, Cursor: cursor}
	if !storage.ValidID(device) || cursor < 0 {
		return result, storage.ErrInvalid
	}
	tx, err := e.Store.DB.BeginTx(ctx, nil)
	if err != nil {
		return result, err
	}
	defer tx.Rollback()
	var latest int64
	if err = tx.QueryRowContext(ctx, "SELECT coalesce(max(sequence),0) FROM change_log WHERE owner=?", owner).Scan(&latest); err != nil {
		return result, err
	}
	if cursor > latest {
		return result, storage.ErrInvalid
	}
	if _, err = tx.ExecContext(ctx, `INSERT INTO devices(owner,id,cursor,seen_at) VALUES(?,?,?,?) ON CONFLICT(owner,id) DO UPDATE SET cursor=excluded.cursor,seen_at=excluded.seen_at`, owner, device, cursor, storage.Now()); err != nil {
		return result, err
	}
	rows, err := tx.QueryContext(ctx, "SELECT sequence,record FROM change_log WHERE owner=? AND sequence>? ORDER BY sequence LIMIT ?", owner, cursor, limit+1)
	if err != nil {
		return result, err
	}
	defer rows.Close()
	for rows.Next() {
		if len(result.Changes) == limit {
			result.More = true
			break
		}
		var change Change
		var raw []byte
		if err = rows.Scan(&change.Sequence, &raw); err != nil {
			return result, err
		}
		if err = json.Unmarshal(raw, &change.Record); err != nil {
			return result, err
		}
		result.Changes = append(result.Changes, change)
		result.Cursor = change.Sequence
	}
	if err = rows.Err(); err != nil {
		return result, err
	}
	if err = rows.Close(); err != nil {
		return result, err
	}
	return result, tx.Commit()
}

func (e *Engine) Subscribe(owner string) (<-chan struct{}, func()) {
	e.mu.Lock()
	defer e.mu.Unlock()
	if e.subscribers == nil {
		e.subscribers = make(map[string]map[chan struct{}]struct{})
	}
	if e.subscribers[owner] == nil {
		e.subscribers[owner] = make(map[chan struct{}]struct{})
	}
	channel := make(chan struct{}, 1)
	e.subscribers[owner][channel] = struct{}{}
	return channel, func() {
		e.mu.Lock()
		defer e.mu.Unlock()
		delete(e.subscribers[owner], channel)
		if len(e.subscribers[owner]) == 0 {
			delete(e.subscribers, owner)
		}
	}
}
func (e *Engine) Notify(owner string) {
	e.mu.Lock()
	defer e.mu.Unlock()
	for c := range e.subscribers[owner] {
		select {
		case c <- struct{}{}:
		default:
		}
	}
}
