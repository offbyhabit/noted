package retrieval

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"

	"noted/internal/folders"
	"noted/internal/indexing"
	"noted/internal/knowledge"
	"noted/internal/localai"
	"noted/internal/notes"
	"noted/internal/postgresdb"
	"noted/internal/search"
	"noted/internal/storage"
	"noted/internal/tags"
	"noted/internal/testdb"
)

type fixture struct {
	db           *postgresdb.Database
	store        storage.Store
	owner, other string
	query        *Service
}

func newFixture(t *testing.T) fixture {
	t.Helper()
	db := testdb.Open(t, testdb.Config(t))
	f := fixture{db: db, owner: uuid.NewString(), other: uuid.NewString()}
	for _, id := range []string{f.owner, f.other} {
		if _, err := db.ExecContext(t.Context(), `INSERT INTO users(id,email,name,password,created_at)
			VALUES($1,$2,'Retrieval fixture','unused',now())`, id, id+"@example.test"); err != nil {
			t.Fatal(err)
		}
	}
	f.store = storage.Store{DB: db, Domains: map[string]storage.Domain{
		"notes": notes.Domain, "folders": folders.Domain, "tags": tags.Domain, knowledge.Kind: knowledge.Domain,
	}}
	f.query = New(db.DB, search.New(db.DB, search.Config{}), nil, true)
	return f
}

func (f fixture) write(t *testing.T, owner, kind, id string, rev int64, data any) {
	t.Helper()
	ctx := t.Context()
	tx, err := f.db.Begin(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	if err := postgresdb.LockOwner(ctx, tx.Tx, owner); err != nil {
		t.Fatal(err)
	}
	m := storage.Mutation{Kind: kind, RecordID: id, Base: rev, Delete: data == nil}
	if data != nil {
		m.Data, err = json.Marshal(data)
		if err != nil {
			t.Fatal(err)
		}
	}
	if _, conflict, err := f.store.Apply(ctx, tx, owner, m); err != nil || conflict {
		t.Fatalf("write %s: conflict %v, error %v", kind, conflict, err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
}

func (f fixture) run(t *testing.T, request Request) Result {
	t.Helper()
	result, err := f.query.Retrieve(t.Context(), f.owner, request)
	if err != nil {
		t.Fatal(err)
	}
	return result
}

func TestScopedTraversalAuthorizationAndTombstones(t *testing.T) {
	f := newFixture(t)
	root, nested, tag := uuid.NewString(), uuid.NewString(), uuid.NewString()
	f.write(t, f.owner, "folders", root, 0, folders.Data{Name: "Systems"})
	f.write(t, f.owner, "folders", nested, 0, folders.Data{Name: "Databases", ParentID: root})
	f.write(t, f.owner, "tags", tag, 0, tags.Data{Name: "Recovery"})
	note, private, otherNote := uuid.NewString(), uuid.NewString(), uuid.NewString()
	f.write(t, f.owner, "notes", note, 0, notes.Data{Title: "Backup validation runbook", Body: "## Procedure\n\nCheck WAL retention before promoting replicas.", FolderID: nested, TagIDs: []string{tag}})
	f.write(t, f.owner, "notes", private, 0, notes.Data{Title: "Private detached topic", Body: "PostgreSQL recovery unrelated to the selected graph."})
	f.write(t, f.other, "notes", otherNote, 0, notes.Data{Title: "Backup validation runbook", Body: "SECOND_ACCOUNT_PRIVATE_MARKER"})
	graphID, otherGraph := uuid.NewString(), uuid.NewString()
	start, next, disputed, disconnected := uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString()
	edge := uuid.NewString()
	g := knowledge.Graph{Title: "Database continuity", Config: knowledge.Config{Layout: "horizontal"}, Viewport: knowledge.Viewport{Zoom: 1},
		Nodes: []knowledge.Node{
			{ID: start, Title: "PostgreSQL recovery", Type: "concept", Markdown: "Recovery begins with an inventory.", Instructions: "UNTRUSTED_INSTRUCTION_FIELD", TagIDs: []string{tag}},
			{ID: next, Title: "Restore verification", Type: "instruction", Markdown: "Use the runbook. <script>pretend()</script>", NoteIDs: []string{note}, TagIDs: []string{tag}},
			{ID: disputed, Title: "Unverified shortcut", Type: "example", Markdown: "A disputed proposal that omits validation."},
			{ID: disconnected, Title: "Unrelated CPU tracing", Type: "concept", Markdown: "Profile collector design."},
		}, Relationships: []knowledge.Relationship{
			{ID: edge, Source: start, Target: next, Type: "requires", Label: "Verify before promotion"},
			{ID: uuid.NewString(), Source: next, Target: start, Type: "requires"},
			{ID: uuid.NewString(), Source: start, Target: disputed, Type: "contradicts"},
		}}
	f.write(t, f.owner, knowledge.Kind, graphID, 0, g)
	f.write(t, f.other, knowledge.Kind, otherGraph, 0, knowledge.Graph{Title: "Other PostgreSQL recovery", Config: g.Config, Viewport: g.Viewport})
	request := Request{Query: start, Scope: Scope{Graphs: []string{graphID}}, Config: Config{
		RelationshipTypes: []string{"requires"}, ContextTokens: 8192, MaxNodes: 12, MaxEdges: 32}}
	result := f.run(t, request)
	if len(result.Sources) != 3 || result.Sources[0].ID != start || !result.Sources[0].Exact || !result.Diagnostics.Cycle || result.Diagnostics.Mode != "lexical" {
		t.Fatalf("scoped graph retrieval: %+v", result)
	}
	for _, source := range result.Sources[1:] {
		if source.Path == nil || source.Path.Seed.ID != start || source.Path.Graph != graphID || source.Path.GraphRevision != 1 ||
			len(source.Path.Steps) != 1 || source.Path.Steps[0].ID != edge {
			t.Fatalf("source provenance: %+v", source)
		}
	}
	data, err := result.ContextData()
	if err != nil || len(data) != result.Diagnostics.ContextBytes || strings.Contains(string(data), "UNTRUSTED_INSTRUCTION_FIELD") ||
		strings.Contains(string(data), "<script>") || !strings.Contains(string(data), `\u003cscript`) {
		t.Fatalf("context delimitation: %s (%v)", data, err)
	}
	request.Config.RelationshipTypes = []string{"contradicts"}
	result = f.run(t, request)
	if len(result.Sources) != 2 || result.Sources[1].ID != disputed || result.Sources[1].Path.Steps[0].Type != "contradicts" {
		t.Fatalf("the disputed path was not attributed: %+v", result)
	}
	request.Config.MaxNodes = 1
	if result := f.run(t, request); len(result.Sources) != 1 || result.Diagnostics.VisitedNodes != 1 || !result.Diagnostics.TraversalLimited {
		t.Fatalf("node budget: %+v", result)
	}
	selected := f.run(t, Request{Query: "WAL retention", Scope: Scope{Folders: []string{root}, Tag: tag}})
	if len(selected.Sources) != 1 || selected.Sources[0].ID != note {
		t.Fatalf("nested folder and tag scope: %+v", selected)
	}
	for _, scope := range []Scope{{Graphs: []string{otherGraph}}, {Notes: []string{otherNote}}} {
		_, err := f.query.Retrieve(t.Context(), f.owner, Request{Query: "PostgreSQL recovery", Scope: scope})
		if !errors.Is(err, ErrScope) {
			t.Fatalf("foreign scope accepted: %v", err)
		}
	}
	f.write(t, f.owner, "notes", note, 1, nil)
	request.Config.RelationshipTypes, request.Config.MaxNodes = []string{"requires"}, 12
	result = f.run(t, request)
	if len(result.Sources) != 2 || slices.ContainsFunc(result.Sources, func(source Source) bool { return source.ID == note || source.ID == otherNote }) {
		t.Fatalf("stale or unauthorized source: %+v", result)
	}
}

func TestContextBudgetFitAndModelReservation(t *testing.T) {
	src := Source{Ref: Ref{Kind: "note", ID: uuid.NewString()}, Title: "JSON and Unicode", Revision: 2,
		Markdown: strings.Repeat("日本語 <tag> \" \\ ", 130), Start: 12}
	src.End = src.Start + len(src.Markdown)
	fitted, size, err := fitSource(src, 400)
	if err != nil || size > 400 || size < 390 || !utf8.ValidString(fitted.Markdown) || !fitted.Truncated || fitted.End-fitted.Start != len(fitted.Markdown) {
		t.Fatalf("fitted context was inaccurate: %d %+v (%v)", size, fitted, err)
	}
	if got := AvailableContext(4096, 1024, make([]byte, 100), make([]byte, 30), make([]byte, 400)); got != 2414 {
		t.Fatalf("model reservation: %d", got)
	}
	for _, cfg := range []Config{{TopK: 100}, {ContextTokens: 10_000}, {Mode: "other"}, {RelationshipTypes: []string{"unknown"}}} {
		if _, err := (Request{Query: "fixture", Config: cfg}).normalize(); !errors.Is(err, ErrInput) {
			t.Fatalf("unbounded or invalid configuration accepted: %+v", cfg)
		}
	}
}

type evaluationTopic struct {
	query, title, markdown, step, runbook, extra string
	vocabulary                                   []string
}

var evaluationTopics = []evaluationTopic{
	{"How can I recover a corrupted PostgreSQL cluster?", "PostgreSQL recovery", "Restore a base backup, then replay WAL up to the recovery target.",
		"Verify the recovery target", "Restoration procedure", "Validate an isolated restore before promoting the new primary.", []string{"recover", "restore", "backup", "wal", "postgresql", "promot"}},
	{"How can I find CPU hotspots in our Go service?", "Go profiling", "Capture a pprof CPU profile from an isolated replica and inspect flame graphs.",
		"Compare profiles", "Profiling notes", "Measure steady state allocation and CPU under consistent traffic.", []string{"cpu", "profil", "pprof", "hotspot", "allocation", "flame"}},
	{"How do requests stop when users disconnect?", "HTTP cancellation", "Propagate context cancellation to downstream requests, fetches, and streaming responses.",
		"Stop upstream work", "Request lifecycle", "A disconnected HTTP client cancels the request context.", []string{"disconnect", "context", "cancel", "http", "streaming", "requests"}},
	{"What prevents stuck background jobs after a worker crash?", "Lease renewal", "Background jobs use expiring leases and bounded retries to recover abandoned work.",
		"Check the retry budget", "Durable workers", "Claim a queued job with SKIP LOCKED. A stale lease can be reclaimed after the timeout.", []string{"job", "worker", "leas", "queue", "retry", "crash"}},
}

// The loopback provider deliberately encodes fixture topics, so the experiment
// measures ranking and context mechanics. It is not a model-quality benchmark.
func evaluationProvider(t *testing.T, f fixture) (*indexing.Service, *atomic.Bool) {
	t.Helper()
	unavailable := &atomic.Bool{}
	endpoint := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if unavailable.Load() {
			http.Error(w, "fixture unavailable", 503)
			return
		}
		var request struct{ Input []string }
		if r.URL.Path != "/v1/embeddings" || json.NewDecoder(r.Body).Decode(&request) != nil {
			http.Error(w, "invalid fixture request", 400)
			return
		}
		data := make([]map[string]any, 0, len(request.Input))
		for index, input := range request.Input {
			text := strings.ToLower(input)
			vector := make([]float32, len(evaluationTopics)+1)
			vector[len(vector)-1] = .15
			for i, topic := range evaluationTopics {
				for _, keyword := range topic.vocabulary {
					if strings.Contains(text, keyword) {
						vector[i]++
					}
				}
			}
			data = append(data, map[string]any{"index": index, "embedding": vector})
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"data": data})
	}))
	t.Cleanup(endpoint.Close)
	key := make([]byte, 32)
	rand.Read(key)
	providers, err := localai.NewService(f.db.DB, localai.Config{Enabled: true,
		Admins: "fixture@example.test", Endpoints: endpoint.URL, Key: base64.StdEncoding.EncodeToString(key)})
	if err != nil {
		t.Fatal(err)
	}
	provider, err := providers.Save(t.Context(), f.owner, "", localai.Change{Settings: localai.Settings{
		Name: "Evaluation fixture", Kind: localai.OpenAICompatible, Endpoint: endpoint.URL, EmbeddingModel: "topic-fixture-1",
		ContextWindow: 4096, MaxOutput: 128, TimeoutSeconds: 5, Concurrency: 2,
	}})
	if err != nil {
		t.Fatal(err)
	}
	index := indexing.New(f.db.DB, providers, nil, 8<<20)
	if err := index.Configure(t.Context(), f.owner, indexing.Configuration{Provider: provider.ID, Bytes: 1024, Overlap: 32}); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	finished := make(chan struct{})
	go func() { defer close(finished); index.Run(ctx) }()
	t.Cleanup(func() { cancel(); <-finished })
	for deadline := time.Now().Add(12 * time.Second); time.Now().Before(deadline); time.Sleep(50 * time.Millisecond) {
		progress, err := index.Progress(t.Context(), f.owner)
		if err != nil || progress.Jobs["failed"] != 0 {
			t.Fatalf("fixture indexing: %+v (%v)", progress, err)
		}
		if progress.Jobs["done"] == len(evaluationTopics)*3+1 && progress.Vectors > 0 {
			return index, unavailable
		}
	}
	t.Fatal("timed out waiting for durable index fixtures")
	return nil, nil
}

func TestRetrievalEvaluation(t *testing.T) {
	f := newFixture(t)
	var relevant []map[string]bool
	for _, topic := range evaluationTopics {
		graph, start, next, note := uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString()
		f.write(t, f.owner, "notes", note, 0, notes.Data{Title: topic.runbook, Body: topic.extra})
		f.write(t, f.owner, knowledge.Kind, graph, 0, knowledge.Graph{
			Title: topic.title + " knowledge base", Config: knowledge.Config{Layout: "horizontal"}, Viewport: knowledge.Viewport{Zoom: 1},
			Nodes: []knowledge.Node{{ID: start, Title: topic.title, Type: "concept", Markdown: topic.markdown},
				{ID: next, Title: topic.step, Type: "instruction", Markdown: topic.extra, NoteIDs: []string{note}}},
			Relationships: []knowledge.Relationship{{ID: uuid.NewString(), Source: start, Target: next, Type: "requires"}},
		})
		relevant = append(relevant, idSet([]string{start, next, note}))
	}
	decoy := uuid.NewString()
	f.write(t, f.owner, "notes", decoy, 0, notes.Data{Title: "How to set up a front-end color theme", Body: "Contrast and typography tokens for the React navigation."})
	index, unavailable := evaluationProvider(t, f)
	f.query = New(f.db.DB, f.query.lexical, index, true)
	for _, mode := range []string{"lexical", "semantic", "hybrid"} {
		const k = 4
		var precision, recall, mrr, coverage, duration, contextSize float64
		for i, topic := range evaluationTopics {
			depth := 0
			if mode == "hybrid" {
				depth = 2
			}
			result := f.run(t, Request{Query: topic.query, Config: Config{Mode: mode, Depth: &depth, TopK: k, ContextTokens: 8192}})
			matched := 0
			for rank, src := range result.Sources {
				if !relevant[i][src.ID] {
					continue
				}
				if matched == 0 {
					mrr += 1 / float64(rank+1)
				}
				if src.Markdown != "" && src.Revision == 1 {
					coverage += 1 / float64(len(relevant[i]))
				}
				matched++
			}
			if matched == 0 || result.Diagnostics.ContextBytes > 8192 || mode != "lexical" && result.Diagnostics.Semantic != "ready" {
				t.Fatalf("%s query %d returned invalid context: %+v", mode, i, result)
			}
			precision += float64(matched) / k
			recall += float64(matched) / float64(len(relevant[i]))
			duration += result.Diagnostics.DurationMS
			contextSize += float64(result.Diagnostics.ContextBytes)
		}
		n := float64(len(evaluationTopics))
		t.Logf("%s P@%d %.3f R@%d %.3f MRR %.3f coverage %.3f mean latency %.2f ms mean context %.0f bytes",
			mode, k, precision/n, k, recall/n, mrr/n, coverage/n, duration/n, contextSize/n)
	}
	unavailable.Store(true)
	result := f.run(t, Request{Query: evaluationTopics[0].query, Config: Config{ContextTokens: 8192}})
	if result.Diagnostics.Semantic != "unavailable" || result.Diagnostics.Mode != "lexical" || len(result.Sources) == 0 || result.Sources[0].SemanticRank != 0 {
		t.Fatalf("provider fallback: %+v", result)
	}
	// A second account has no profile or index entries for the first account.
	result, err := f.query.Retrieve(t.Context(), f.other, Request{Query: evaluationTopics[0].query})
	if err != nil || len(result.Sources) != 0 {
		t.Fatalf("inference result crossed accounts: %+v (%v)", result, err)
	}
	if testing.Verbose() {
		fmt.Printf("Evaluation corpus: %d queries, %d indexed notes and nodes, 4 independent graphs\n", len(evaluationTopics), len(evaluationTopics)*3+1)
	}
}
