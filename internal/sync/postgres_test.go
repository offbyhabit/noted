package sync_test

import (
	"context"
	"encoding/json"
	"reflect"
	"testing"
	"time"

	"github.com/google/uuid"

	"noted/internal/notes"
	"noted/internal/postgresdb"
	"noted/internal/storage"
	syncengine "noted/internal/sync"
	"noted/internal/testdb"
	"noted/internal/users"
)

func TestPostgreSQLCommitOrderAndRollback(t *testing.T) {
	db := testdb.Open(t, testdb.Config(t))
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	account := func(email string) string {
		t.Helper()
		tx, err := db.Begin(ctx, nil)
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback()
		user, err := users.Create(ctx, tx, "Synchronization fixture", email, "fixture hash")
		if err != nil {
			t.Fatal(err)
		}
		if err := tx.Commit(); err != nil {
			t.Fatal(err)
		}
		return user.ID
	}
	owner, other := account("owner@example.test"), account("other@example.test")
	store := storage.Store{DB: db, Domains: map[string]storage.Domain{"notes": notes.Domain}}
	engine := syncengine.Engine{Store: store}
	deviceA, deviceB := uuid.NewString(), uuid.NewString()
	mutation := func() storage.Mutation {
		return storage.Mutation{
			ID: uuid.NewString(), Kind: "notes", RecordID: uuid.NewString(),
			Data: json.RawMessage(`{"title":"Concurrent note","body":"Commit order fixture"}`),
		}
	}
	hold := func(m storage.Mutation) *postgresdb.Transaction {
		t.Helper()
		tx, err := db.Begin(ctx, nil)
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { tx.Rollback() })
		if err := postgresdb.LockOwner(ctx, tx.Tx, owner); err != nil {
			t.Fatal(err)
		}
		if _, conflict, err := store.Apply(ctx, tx, owner, m); err != nil || conflict {
			t.Fatalf("failed to stage change: %v", err)
		}
		return tx
	}
	rolledBack := mutation()
	if err := hold(rolledBack).Rollback(); err != nil {
		t.Fatal(err)
	}
	first, second := mutation(), mutation()
	firstTx := hold(first)
	type pushResult struct {
		result syncengine.Result
		err    error
	}
	started, pushed := make(chan struct{}), make(chan pushResult, 1)
	go func() {
		close(started)
		result, err := engine.Push(ctx, owner, deviceB, second)
		pushed <- pushResult{result, err}
	}()
	<-started
	// Another account can commit while the first account's writer is still held.
	if result, err := engine.Push(ctx, other, uuid.NewString(), mutation()); err != nil || result.Status != "applied" {
		t.Fatalf("independent account failed to write: %v", err)
	}
	select {
	case result := <-pushed:
		t.Fatalf("later write finished before the first commit: %v", result.err)
	default:
	}
	if err := firstTx.Commit(); err != nil {
		t.Fatal(err)
	}
	feed, err := engine.Pull(ctx, owner, deviceA, 0)
	if err != nil {
		t.Fatal(err)
	}
	result := <-pushed
	if result.err != nil || result.result.Status != "applied" {
		t.Fatalf("later write failed: %v", result.err)
	}
	remainder, err := engine.Pull(ctx, owner, deviceA, feed.Cursor)
	if err != nil {
		t.Fatal(err)
	}
	changes := append(feed.Changes, remainder.Changes...)
	var ids []string
	var sequences []int64
	for _, change := range changes {
		ids = append(ids, change.Record.ID)
		sequences = append(sequences, change.Sequence)
	}
	if !reflect.DeepEqual(ids, []string{first.RecordID, second.RecordID}) ||
		!reflect.DeepEqual(sequences, []int64{1, 2}) {
		t.Fatalf("pull skipped or reordered committed changes: %v", sequences)
	}
}
