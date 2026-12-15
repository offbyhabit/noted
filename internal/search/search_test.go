package search

import (
	"errors"
	"math"
	"reflect"
	"testing"

	"noted/internal/testdb"
)

func TestIdentifiersAreScopedByKind(t *testing.T) {
	index := NewIdentifiers()
	for _, kind := range []Kind{NoteKind, GraphKind, NodeKind, ChunkKind} {
		ref := Reference{Kind: kind, ID: "shared-id"}
		index.Put(ref, "  CAFE\u0301  API ")
		if !index.Has(ref) || !reflect.DeepEqual(index.Match(kind, "Café API"), []Reference{ref}) {
			t.Fatalf("missing exact index entry for %s", kind)
		}
	}
	index.Delete(Reference{Kind: NodeKind, ID: "shared-id"})
	if len(index.Match(NodeKind, "cafe api")) != 0 || len(index.Match(GraphKind, "cafe api")) != 1 {
		t.Fatal("deleting a node alias changed another index partition")
	}
}

func TestLexicalRankingAndRevision(t *testing.T) {
	index := NewLexical(1 << 20)
	for _, doc := range []Document{
		{ID: "body", Revision: 1, Title: "Release checklist", Body: "redis backup ready"},
		{ID: "title", Revision: 2, Title: "Redis backup", Body: "release checklist ready", Folder: "ops", Favorite: true, TagIDs: []string{"a"}, Tags: []string{"Café"}},
		{ID: "tag", Revision: 1, Title: "Release notes", Body: "launch checklist ready", Tags: []string{"redis backup"}},
		{ID: "code", Revision: 1, Title: "Compiler", Body: "pkg.api/parse_frame C++ ไทย"},
		{ID: "unicode", Revision: 1, Title: "Unicode", Body: "Συνάρτηση"},
	} {
		if err := index.Put(doc); err != nil {
			t.Fatal(err)
		}
	}
	check := func(query string, filter Filter, limit, offset int, want ...string) {
		t.Helper()
		hits, err := index.Search(t.Context(), query, filter, limit, offset)
		if err != nil || len(hits) != len(want) {
			t.Fatalf("query %q returned %v, %v, want %v", query, hits, err, want)
		}
		for i := range want {
			if hits[i].ID != want[i] {
				t.Fatalf("query %q returned %v, want %v", query, hits, want)
			}
		}
	}
	check("Redis backup", Filter{}, 25, 0, "title", "tag", "body")
	check("redis back", Filter{}, 1, 1, "tag")
	check("REDIS back", Filter{Folder: "ops", Tag: "a", Favorite: new(true)}, 25, 0, "title")
	check("cafe", Filter{}, 25, 0, "title")
	check("pkg.api/parse_f", Filter{}, 25, 0, "code")
	check("C++", Filter{}, 25, 0, "code")
	check("ไทย", Filter{}, 25, 0, "code")
	check("συνά", Filter{}, 25, 0, "unicode")
	check("missing term", Filter{}, 25, 0)
	if err := index.Put(Document{ID: "title", Revision: 1, Title: "stale"}); err != nil {
		t.Fatal(err)
	}
	if hit, ok := index.Exact("title"); !ok || hit.Revision != 2 {
		t.Fatal("an older revision replaced current terms")
	}
	if err := index.Put(Document{ID: "title", Revision: 3, Title: "new content"}); err != nil {
		t.Fatal(err)
	}
	index.Delete("tag")
	check("redis backup", Filter{}, 25, 0, "body")
	check("new content", Filter{}, 25, 0, "title")
	stats := index.Stats()
	if stats.Documents != 4 || stats.Terms == 0 || stats.MemoryBytes <= 0 {
		t.Fatalf("incorrect statistics: %+v", stats)
	}
	if err := NewLexical(300).Put(Document{ID: "bounded", Title: "note"}); !errors.Is(err, ErrMemoryLimit) {
		t.Fatalf("memory limit error: %v", err)
	}
}

func TestExactVectorsCosineAndBounds(t *testing.T) {
	index, err := NewExactVectors(3, 1024)
	if err != nil {
		t.Fatal(err)
	}
	for id, vector := range map[string][]float32{"front": {0, 8, 0}, "negative": {0, -10, 0}, "angle": {1, 1, 0}, "a-tie": {0, 1, 0}} {
		if err := index.Put(id, vector); err != nil {
			t.Fatal(err)
		}
	}
	hits, err := index.Nearest(t.Context(), []float32{0, 3, 0}, 3)
	if err != nil || len(hits) != 3 || hits[0].ID != "a-tie" || hits[1].ID != "front" ||
		hits[2].ID != "angle" || math.Abs(float64(hits[2].Similarity)-math.Sqrt(.5)) > 1e-6 {
		t.Fatalf("unexpected neighbors: %v (%v)", hits, err)
	}
	index.Delete("front")
	if err := index.Put("negative", []float32{0, 1, 0}); err != nil {
		t.Fatal(err)
	}
	hits, err = index.Nearest(t.Context(), []float32{0, 1, 0}, 3)
	if err != nil || len(hits) != 3 || hits[1].ID != "negative" {
		t.Fatalf("replace/delete: %v (%v)", hits, err)
	}
	for _, vector := range [][]float32{{0, 0, 0}, {1, 2}, {1, float32(math.NaN()), 2}} {
		if err := index.Put("invalid", vector); !errors.Is(err, ErrVector) {
			t.Fatalf("accepted invalid vector: %v", vector)
		}
	}
	limited, err := NewExactVectors(3, 160)
	if err != nil {
		t.Fatal(err)
	}
	if err = limited.Put("a", []float32{1, 0, 0}); err != nil {
		t.Fatal(err)
	}
	if err = limited.Put("b", []float32{0, 1, 0}); !errors.Is(err, ErrMemoryLimit) {
		t.Fatalf("capacity error: %v", err)
	}
	if size, used := limited.Stats(); size != 1 || used > 160 {
		t.Fatalf("capacity exceeded: %d vectors, %d bytes", size, used)
	}
}

func TestAuthoritativeResultValidationAndMemoryLimit(t *testing.T) {
	db := testdb.Open(t, testdb.Config(t))
	ctx := t.Context()
	const owner = "10000000-0000-4000-8000-000000000001"
	const other = "10000000-0000-4000-8000-000000000002"
	const note = "20000000-0000-4000-8000-000000000001"
	for _, id := range []string{owner, other} {
		if _, err := db.ExecContext(ctx, `INSERT INTO users(id,email,name,password,created_at) VALUES($1,$2,'Fixture','unused',now())`, id, id+"@example.test"); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO notes(owner,id,revision,data,updated_at)
		VALUES($1,$2,2,'{"title":"Private fixture","state":"active"}',0)`, owner, note); err != nil {
		t.Fatal(err)
	}
	engine := New(db.DB, Config{MemoryBytes: 800, ResidentAccounts: 1})
	tx, err := engine.read(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	for _, scenario := range []struct {
		owner    string
		revision int64
		want     int
	}{{owner, 1, 0}, {other, 2, 0}, {owner, 2, 1}} {
		records, err := validatedNotes(ctx, tx, scenario.owner, []Hit{{ID: note, Revision: scenario.revision}})
		if err != nil || len(records) != scenario.want {
			t.Fatalf("authoritative check: %d results, %v", len(records), err)
		}
	}
	if _, err := engine.Notes(ctx, owner, "private", Filter{}, 25, 0); !errors.Is(err, ErrMemoryLimit) {
		t.Fatalf("expected a memory rejection, got %v", err)
	}
	stats, err := engine.Diagnostics(ctx, owner)
	if err != nil || stats.Status != "limited" || stats.Documents != 0 || stats.RefreshFailures != 1 {
		t.Fatalf("unexpected limited index diagnostics: %+v (%v)", stats, err)
	}
	stats, err = engine.Diagnostics(ctx, other)
	if err != nil || stats.Status != "ready" || stats.Documents != 0 {
		t.Fatalf("an unrelated account was affected: %+v (%v)", stats, err)
	}
}

func TestResidentAccountsDoNotEvictBusyIndexes(t *testing.T) {
	engine := New(nil, Config{MemoryBytes: 4096, ResidentAccounts: 2})
	first, err := engine.acquire(t.Context(), "first", true)
	if err != nil {
		t.Fatal(err)
	}
	defer engine.release(first)
	second, err := engine.acquire(t.Context(), "second", true)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := engine.acquire(t.Context(), "third", true); !errors.Is(err, ErrBusy) {
		engine.release(second)
		t.Fatalf("busy index acquisition error: %v", err)
	}
	engine.release(second)
	third, err := engine.acquire(t.Context(), "third", true)
	if err != nil {
		t.Fatal(err)
	}
	defer engine.release(third)
	if len(engine.accounts) != 2 || engine.accounts["first"] != first || engine.accounts["second"] != nil {
		t.Fatal("account eviction changed a referenced index")
	}
}
