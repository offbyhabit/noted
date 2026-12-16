package indexing

import (
	"crypto/rand"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"github.com/google/uuid"

	"noted/internal/knowledge"
	"noted/internal/localai"
	"noted/internal/notes"
	"noted/internal/postgresdb"
	"noted/internal/storage"
	"noted/internal/testdb"
)

func TestDurableIndexingAcrossSourceChangesModelChangesAndRestart(t *testing.T) {
	db := testdb.Open(t, testdb.Config(t))
	ctx := t.Context()
	owner, other := uuid.NewString(), uuid.NewString()
	for _, id := range []string{owner, other} {
		if _, err := db.ExecContext(ctx, "INSERT INTO users(id,email,name,password,created_at) VALUES($1,$2,'Fixture','unused',now())", id, id+"@example.test"); err != nil {
			t.Fatal(err)
		}
	}
	var dimensions atomic.Int32
	var requests atomic.Int64
	var unavailable atomic.Bool
	dimensions.Store(3)
	model := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var input struct {
			Input []string `json:"input"`
		}
		if r.URL.Path != "/v1/embeddings" || json.NewDecoder(r.Body).Decode(&input) != nil {
			http.Error(w, "invalid fixture request", 400)
			return
		}
		requests.Add(1)
		if unavailable.Load() {
			http.Error(w, "fixture unavailable", 503)
			return
		}
		type row struct {
			Index     int       `json:"index"`
			Embedding []float32 `json:"embedding"`
		}
		vectors := make([]row, len(input.Input))
		for index := range vectors {
			vector := make([]float32, dimensions.Load())
			vector[0] = 1
			vectors[index] = row{Index: index, Embedding: vector}
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"data": vectors})
	}))
	defer model.Close()
	key := make([]byte, 32)
	rand.Read(key)
	providers, err := localai.NewService(db.DB, localai.Config{Enabled: true, Admins: "fixture@example.test",
		Endpoints: model.URL, Key: base64.StdEncoding.EncodeToString(key)})
	if err != nil {
		t.Fatal(err)
	}
	settings := localai.Change{Settings: localai.Settings{Name: "Embedding fixture", Kind: localai.OpenAICompatible, Endpoint: model.URL,
		EmbeddingModel: "fixture-v1", ContextWindow: 2048, MaxOutput: 128, TimeoutSeconds: 5, Concurrency: 2}}
	provider, err := providers.Save(ctx, owner, "", settings)
	if err != nil {
		t.Fatal(err)
	}
	worker := New(db.DB, providers, nil, 8<<20)
	store := storage.Store{DB: db, Domains: map[string]storage.Domain{"notes": notes.Domain, knowledge.Kind: knowledge.Domain}}
	write := func(kind, id string, revision int64, data any) {
		t.Helper()
		tx, err := db.Begin(ctx, nil)
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback()
		if err := postgresdb.LockOwner(ctx, tx.Tx, owner); err != nil {
			t.Fatal(err)
		}
		mutation := storage.Mutation{Kind: kind, RecordID: id, Base: revision, Delete: data == nil}
		if data != nil {
			mutation.Data, err = json.Marshal(data)
			if err != nil {
				t.Fatal(err)
			}
		}
		if _, conflict, err := store.Apply(ctx, tx, owner, mutation); err != nil || conflict {
			t.Fatalf("source write: %v (conflict %v)", err, conflict)
		}
		if err := tx.Commit(); err != nil {
			t.Fatal(err)
		}
	}
	drain := func() {
		t.Helper()
		for {
			item, err := worker.claim(ctx)
			if errors.Is(err, sql.ErrNoRows) {
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			worker.execute(ctx, item)
		}
	}
	noteID, graphID, nodeID := uuid.NewString(), uuid.NewString(), uuid.NewString()
	note := notes.Data{Title: "Incident runbook", Body: "## Restore\n\nVerify the backup before restarting.", State: "active"}
	write("notes", noteID, 0, note)
	write(knowledge.Kind, graphID, 0, knowledge.Graph{Title: "Operations", Config: knowledge.Config{Layout: "horizontal"},
		Viewport: knowledge.Viewport{Zoom: 1}, Nodes: []knowledge.Node{{ID: nodeID, Title: "Recovery", Type: "concept",
			Markdown: "Confirm a restore succeeded.", NoteIDs: []string{noteID}}}})
	if err := worker.Configure(ctx, owner, Configuration{Provider: provider.ID, Bytes: 768, Overlap: 40}); err != nil {
		t.Fatal(err)
	}
	drain()
	progress, err := worker.Progress(ctx, owner)
	if err != nil || progress.Profile == nil || progress.Vectors != 2 || progress.Jobs["done"] != 2 {
		t.Fatalf("initial index: %+v (%v)", progress, err)
	}
	restarted := New(db.DB, providers, nil, 8<<20)
	hits, err := restarted.Nearest(ctx, owner, []float32{1, 0, 0}, 4)
	if err != nil || len(hits) != 2 {
		t.Fatalf("restored vectors: %v (%v)", hits, err)
	}
	matched, err := restarted.Semantic(ctx, owner, "recovery", 1, func(source SemanticSource) bool {
		return source.Graph == graphID && source.Kind == "node"
	})
	if err != nil || len(matched) != 1 || matched[0].ID != nodeID || matched[0].Revision != 1 || matched[0].Similarity < .99 {
		t.Fatalf("scoped semantic search: %+v (%v)", matched, err)
	}
	if _, err := restarted.Nearest(ctx, other, []float32{1, 0, 0}, 4); !errors.Is(err, ErrNoProfile) {
		t.Fatalf("cross-account retrieval: %v", err)
	}

	before := requests.Load()
	note.Favorite = true
	write("notes", noteID, 1, note)
	progress, err = worker.Progress(ctx, owner)
	if err != nil || progress.Vectors != 0 || progress.Jobs["queued"] != 2 {
		t.Fatalf("old note and linked node vectors still active: %+v (%v)", progress, err)
	}
	if _, err := restarted.Semantic(ctx, owner, "recovery", 4, func(source SemanticSource) bool { return true }); !errors.Is(err, ErrNoEmbeddings) {
		t.Fatalf("stale vectors were considered for retrieval: %v", err)
	}
	drain()
	if requests.Load() != before {
		t.Fatal("unchanged text was sent for redundant embeddings")
	}
	var linkedRevision int64
	if err := db.QueryRowContext(ctx, `SELECT (c.metadata->'linkedNotes'->0->>'revision')::bigint
		FROM knowledge_chunks c JOIN embedding_jobs j ON j.owner=c.owner AND j.id=c.job
		WHERE c.owner=$1 AND j.source=$2`, owner, nodeID).Scan(&linkedRevision); err != nil || linkedRevision != 2 {
		t.Fatalf("linked note revision was not refreshed: %d (%v)", linkedRevision, err)
	}

	dimensions.Store(4)
	note.Body = "Unrelated new Markdown with its own vector."
	write("notes", noteID, 2, note)
	drain()
	progress, err = worker.Progress(ctx, owner)
	if err != nil || progress.Jobs["failed"] != 1 || progress.Failure != "incompatible_dimensions" || progress.Profile.Dimensions != 3 {
		t.Fatalf("mixed embedding dimensions: %+v (%v)", progress, err)
	}
	settings.EmbeddingModel = "fixture-v2"
	if _, err := providers.Save(ctx, owner, provider.ID, settings); err != nil {
		t.Fatal(err)
	}
	drain()
	progress, err = worker.Progress(ctx, owner)
	if err != nil || progress.Profile.Model != "fixture-v2" || progress.Profile.Dimensions != 4 || progress.Vectors != 2 {
		t.Fatalf("model generation did not rebuild: %+v (%v)", progress, err)
	}

	write("notes", noteID, 3, nil)
	drain()
	progress, err = worker.Progress(ctx, owner)
	if err != nil || progress.Vectors != 1 || progress.Jobs["done"] != 1 {
		t.Fatalf("deletion did not remove its derived data: %+v (%v)", progress, err)
	}
	if err := worker.Cancel(ctx, owner); err != nil {
		t.Fatal(err)
	}
	progress, err = worker.Progress(ctx, owner)
	if err != nil || progress.Index != "paused" || progress.Vectors != 0 {
		t.Fatalf("paused index returned vectors: %+v (%v)", progress, err)
	}
	if err := worker.Rebuild(ctx, owner); err != nil {
		t.Fatal(err)
	}
	oldLease, err := worker.claim(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, "UPDATE embedding_jobs SET lease_until=now()-interval '1 minute' WHERE owner=$1 AND id=$2", owner, oldLease.ID); err != nil {
		t.Fatal(err)
	}
	recovered, err := worker.claim(ctx)
	if err != nil || recovered.ID != oldLease.ID || recovered.Lease == oldLease.Lease {
		t.Fatalf("expired work was not recovered: %+v (%v)", recovered, err)
	}
	if err := worker.process(ctx, oldLease); !errors.Is(err, ErrStaleJob) {
		t.Fatalf("former lease could overwrite newer work: %v", err)
	}
	worker.execute(ctx, recovered)
	progress, err = worker.Progress(ctx, owner)
	if err != nil || progress.Jobs["done"] != 1 || progress.Vectors != 1 {
		t.Fatalf("recovered work was not committed: %+v (%v)", progress, err)
	}

	noteID = uuid.NewString()
	note.Body = "Retry when a local inference server restarts."
	write("notes", noteID, 0, note)
	unavailable.Store(true)
	drain()
	var waiting bool
	if err := db.QueryRowContext(ctx, `SELECT available_at>now() AND attempts=1 AND failure='provider_unavailable'
		FROM embedding_jobs WHERE owner=$1 AND source=$2 AND state='queued'`, owner, noteID).Scan(&waiting); err != nil || !waiting {
		t.Fatalf("transient provider failure was not scheduled for retry: %v", err)
	}
	unavailable.Store(false)
	if _, err := db.ExecContext(ctx, `UPDATE embedding_jobs SET available_at=now()-interval '1 second' WHERE owner=$1 AND source=$2`, owner, noteID); err != nil {
		t.Fatal(err)
	}
	drain()
	progress, err = worker.Progress(ctx, owner)
	if err != nil || progress.Jobs["done"] != 2 || progress.Vectors != 2 {
		t.Fatalf("transient failure did not recover: %+v (%v)", progress, err)
	}
}
