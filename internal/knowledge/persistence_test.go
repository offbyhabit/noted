package knowledge

import (
	"encoding/json"
	"testing"

	"github.com/google/uuid"

	"noted/internal/storage"
	"noted/internal/testdb"
)

func TestRelationalProjectionPreservesGraphOwnership(t *testing.T) {
	db := testdb.Open(t, testdb.Config(t))
	ctx := t.Context()
	owner, id := uuid.NewString(), uuid.NewString()
	tx, err := db.Begin(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, "INSERT INTO users(id,email,name,password,created_at) VALUES($1,'graph@example.test','Fixture','unused',now())", owner); err != nil {
		t.Fatal(err)
	}
	first, second := uuid.NewString(), uuid.NewString()
	graph := Graph{Title: "Fixture", Config: Config{Layout: "horizontal"}, Viewport: Viewport{Zoom: 1},
		Nodes:         []Node{{ID: first, Title: "Source", Type: "document"}, {ID: second, Title: "Example", Type: "example", X: 50}},
		Relationships: []Relationship{{ID: uuid.NewString(), Source: first, Target: second, Type: "contains"}}}
	raw, err := json.Marshal(graph)
	if err != nil {
		t.Fatal(err)
	}
	store := storage.Store{DB: db, Domains: map[string]storage.Domain{Kind: Domain}}
	_, conflict, err := store.Apply(ctx, tx, owner, storage.Mutation{Kind: Kind, RecordID: id, Data: raw})
	if err != nil || conflict {
		t.Fatalf("apply graph: conflicted=%v, error=%v", conflict, err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	index, revision, err := Index(ctx, db.DB, owner, id)
	if err != nil || revision != 1 || index.Size() != 2 {
		t.Fatalf("load graph index: revision=%d, error=%v", revision, err)
	}
}
