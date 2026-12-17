package server

import (
	"bufio"
	"bytes"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"noted/internal/apitokens"
	"noted/internal/knowledge"
	"noted/internal/localai"
	"noted/internal/retrieval"
	"noted/internal/storage"
	"noted/internal/testdb"
)

type issuedFixture struct {
	apitokens.Token
	Secret string `json:"secret"`
}

func bearerRequest(t *testing.T, app *httptest.Server, method, path, token string, data any) *http.Response {
	t.Helper()
	var body []byte
	if data != nil {
		var err error
		body, err = json.Marshal(data)
		if err != nil {
			t.Fatal(err)
		}
	}
	request, err := http.NewRequestWithContext(t.Context(), method, app.URL+"/api/v1"+path, bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	request.Header.Set("Authorization", "Bearer "+token)
	request.Header.Set("Content-Type", "application/json")
	response, err := app.Client().Do(request)
	if err != nil {
		t.Fatal(err)
	}
	return response
}

func readBearer(t *testing.T, app *httptest.Server, method, path, token string, data any, code int, out any) {
	t.Helper()
	response := bearerRequest(t, app, method, path, token, data)
	defer response.Body.Close()
	if response.StatusCode != code || response.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("%s %s received status %d, wanted %d", method, path, response.StatusCode, code)
	}
	if out != nil {
		if err := json.NewDecoder(response.Body).Decode(out); err != nil {
			t.Fatal(err)
		}
	}
}

func saveGraph(t *testing.T, b testBrowser, title string, links []string) string {
	t.Helper()
	id := uuid.NewString()
	data := knowledge.Graph{Title: title, Config: knowledge.Config{Layout: "horizontal"}, Viewport: knowledge.Viewport{Zoom: 1},
		Nodes: []knowledge.Node{{ID: uuid.NewString(), Title: "Recovery topic", Markdown: "Recovery topic documentation", Type: "concept", NoteIDs: links}}}
	b.request(t, "PUT", "/knowledgegraphs/"+id, map[string]any{"base": 0, "data": data}, 201, nil)
	return id
}

func createToken(t *testing.T, b testBrowser, scopes []string, grants retrieval.Scope) issuedFixture {
	t.Helper()
	var issued issuedFixture
	b.request(t, "POST", "/account/api-tokens", apitokens.Request{Name: "Scoped fixture", Scopes: scopes, Grants: grants, ExpiresDays: 7}, 201, &issued)
	if !strings.HasPrefix(issued.Secret, apitokens.Prefix) || len(issued.Secret) != len(apitokens.Prefix)+43 {
		t.Fatal("invalid one-time token secret")
	}
	return issued
}

func TestKnowledgeTokenGrantsAndRevocation(t *testing.T) {
	db := testdb.Open(t, testdb.Config(t))
	appHandler, err := New(t.Context(), db, nil, Config{PublicURL: "http://localhost:8080", Registration: true}, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	app := httptest.NewServer(appHandler)
	defer app.Close()
	a, b := browser(t, app.URL), browser(t, app.URL)
	owner := register(t, a, "a@example.test")
	register(t, b, "b@example.test")
	root, child, unrelated := uuid.NewString(), uuid.NewString(), uuid.NewString()
	a.request(t, "PUT", "/folders/"+root, map[string]any{"base": 0, "data": map[string]string{"name": "Engineering"}}, 201, nil)
	a.request(t, "PUT", "/folders/"+child, map[string]any{"base": 0, "data": map[string]string{"name": "Runbooks", "parentId": root}}, 201, nil)
	a.request(t, "PUT", "/folders/"+unrelated, map[string]any{"base": 0, "data": map[string]string{"name": "Unselected"}}, 201, nil)
	linked, nested, private, foreign := uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString()
	for _, fixture := range []struct{ id, title, folder string }{
		{linked, "Linked recovery", ""}, {nested, "Nested recovery", child}, {private, "Unselected recovery", unrelated},
	} {
		a.request(t, "PUT", "/notes/"+fixture.id, map[string]any{"base": 0, "data": note(fixture.title, "Recovery topic", fixture.folder)}, 201, nil)
	}
	b.request(t, "PUT", "/notes/"+foreign, map[string]any{"base": 0, "data": note("Second account", "Recovery topic", "")}, 201, nil)
	allowedGraph := saveGraph(t, a, "Allowed recovery graph", []string{linked})
	privateGraph := saveGraph(t, a, "Unselected recovery graph", []string{private})
	foreignGraph := saveGraph(t, b, "Second account graph", []string{foreign})
	a.request(t, "POST", "/account/api-tokens", apitokens.Request{Name: "Blank scope", Scopes: []string{apitokens.Read}, ExpiresDays: 7}, 422, nil)
	a.request(t, "POST", "/account/api-tokens", apitokens.Request{Name: "Invalid scope", Scopes: []string{apitokens.Read}, Grants: retrieval.Scope{Graphs: []string{foreignGraph}}, ExpiresDays: 7}, 404, nil)
	issued := createToken(t, a, []string{apitokens.Read}, retrieval.Scope{Graphs: []string{allowedGraph}})
	var stored []byte
	if err := db.QueryRowContext(t.Context(), `SELECT digest FROM knowledge_api_tokens WHERE owner=$1 AND id=$2`, owner.ID, issued.ID).Scan(&stored); err != nil || len(stored) != 32 || string(stored) == issued.Secret {
		t.Fatalf("stored token did not contain a digest: %v", err)
	}
	a.request(t, "GET", "/knowledge/graphs", nil, 401, nil)
	readBearer(t, app, "GET", "/notes", issued.Secret, nil, 401, nil)
	var graphs []externalGraphSummary
	readBearer(t, app, "GET", "/knowledge/graphs", issued.Secret, nil, 200, &graphs)
	if len(graphs) != 1 || graphs[0].ID != allowedGraph {
		t.Fatal("graph list exceeded the grant")
	}
	var record storage.Record
	readBearer(t, app, "GET", "/knowledge/graphs/"+allowedGraph, issued.Secret, nil, 200, &record)
	if record.ID != allowedGraph || record.Revision != 1 {
		t.Fatal("authorized graph did not load")
	}
	for _, id := range []string{privateGraph, foreignGraph} {
		readBearer(t, app, "GET", "/knowledge/graphs/"+id, issued.Secret, nil, 404, nil)
		readBearer(t, app, "POST", "/knowledge/retrieve", issued.Secret, retrieval.Request{Query: "Recovery", Scope: retrieval.Scope{Graphs: []string{id}}}, 404, nil)
	}
	for _, invalid := range []retrieval.Scope{{Notes: []string{private}}, {Notes: []string{foreign}}, {Folders: []string{root}}} {
		readBearer(t, app, "POST", "/knowledge/context", issued.Secret, retrieval.Request{Query: "Recovery", Scope: invalid}, 404, nil)
	}
	var result retrieval.Result
	readBearer(t, app, "POST", "/knowledge/retrieve", issued.Secret, retrieval.Request{Query: "Recovery", Config: retrieval.Config{ContextTokens: 8192}}, 200, &result)
	if len(result.Sources) < 2 {
		t.Fatal("no graph and linked note results")
	}
	for _, source := range result.Sources {
		if source.Kind == "note" && source.ID != linked || source.Kind == "node" && source.Graph != allowedGraph || source.Kind == "graph" && source.ID != allowedGraph {
			t.Fatal("a source outside the grant was retrieved")
		}
	}
	readBearer(t, app, "POST", "/ai/chat", issued.Secret, map[string]string{"text": "Recovery"}, 403, nil)
	var listed []map[string]any
	a.request(t, "GET", "/account/api-tokens", nil, 200, &listed)
	if len(listed) != 1 || listed[0]["secret"] != nil || listed[0]["digest"] != nil || listed[0]["lastUsedAt"] == nil {
		t.Fatal("token list disclosed a secret or missed usage")
	}
	b.request(t, "DELETE", "/account/api-tokens/"+issued.ID, nil, 404, nil)
	a.request(t, "DELETE", "/account/api-tokens/"+issued.ID, nil, 204, nil)
	readBearer(t, app, "GET", "/knowledge/graphs", issued.Secret, nil, 401, nil)
	mixed := createToken(t, a, []string{apitokens.Read}, retrieval.Scope{Graphs: []string{allowedGraph}, Folders: []string{root}})
	readBearer(t, app, "POST", "/knowledge/search", mixed.Secret, retrieval.Request{Query: nested}, 200, &result)
	if len(result.Sources) == 0 || result.Sources[0].ID != nested {
		t.Fatalf("nested notebook grant omitted a permitted note: %+v", result.Diagnostics)
	}
	readBearer(t, app, "POST", "/knowledge/retrieve", mixed.Secret, retrieval.Request{Query: "Recovery", Scope: retrieval.Scope{Notes: []string{private}}}, 404, nil)
	if _, err := db.ExecContext(t.Context(), `UPDATE knowledge_api_tokens SET expires_at=now()-interval '1 second', created_at=now()-interval '1 day'
		WHERE owner=$1 AND id=$2`, owner.ID, mixed.ID); err != nil {
		t.Fatal(err)
	}
	readBearer(t, app, "GET", "/knowledge/graphs", mixed.Secret, nil, 401, nil)
	quota := createToken(t, a, []string{apitokens.Read}, retrieval.Scope{Notes: []string{linked}})
	for range apitokens.PerMinute {
		readBearer(t, app, "GET", "/knowledge/graphs", quota.Secret, nil, 200, nil)
	}
	readBearer(t, app, "GET", "/knowledge/graphs", quota.Secret, nil, 429, nil)
}

func TestKnowledgeChatScopeJSONAndStreamingRevocation(t *testing.T) {
	stopped := make(chan struct{})
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request struct{ Messages []localai.Message }
		if r.URL.Path != "/v1/chat/completions" || json.NewDecoder(r.Body).Decode(&request) != nil || len(request.Messages) < 2 {
			http.Error(w, "invalid fixture request", 422)
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"Ready\"}}]}\n\n")
		w.(http.Flusher).Flush()
		if strings.Contains(request.Messages[len(request.Messages)-1].Content, "streaming fixture") {
			<-r.Context().Done()
			close(stopped)
			return
		}
		fmt.Fprint(w, "data: [DONE]\n\n")
	}))
	defer provider.Close()
	key := make([]byte, 32)
	if _, err := rand.Read(key); err != nil {
		t.Fatal(err)
	}
	db := testdb.Open(t, testdb.Config(t))
	const email = "admin@example.test"
	handler, err := New(t.Context(), db, nil, Config{PublicURL: "http://localhost:8080", Registration: true,
		LocalAI: localai.Config{Enabled: true, Admins: email, Endpoints: provider.URL, Key: base64.StdEncoding.EncodeToString(key)}},
		slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	app := httptest.NewServer(handler)
	defer app.Close()
	a := browser(t, app.URL)
	register(t, a, email)
	var model localai.Provider
	a.request(t, "POST", "/local-ai/providers", localai.Change{Settings: localai.Settings{Name: "Test model", Kind: localai.OpenAICompatible,
		Endpoint: provider.URL, ChatModel: "fixture", ContextWindow: 4096, MaxOutput: 256, TimeoutSeconds: 10, Concurrency: 2}}, 201, &model)
	issued := createToken(t, a, []string{apitokens.Chat}, retrieval.Scope{})
	readBearer(t, app, "GET", "/knowledge/graphs", issued.Secret, nil, 403, nil)
	readBearer(t, app, "POST", "/ai/chat", issued.Secret, map[string]any{"providerId": model.ID, "text": "Recovery", "useKnowledge": true}, 403, nil)
	var response struct{ Text string }
	readBearer(t, app, "POST", "/ai/chat", issued.Secret, map[string]any{"providerId": model.ID, "text": "Smoke"}, 200, &response)
	if response.Text != "Ready" {
		t.Fatal("JSON chat did not contain the local provider output")
	}
	stream := bearerRequest(t, app, "POST", "/ai/chat", issued.Secret, map[string]any{"providerId": model.ID, "text": "streaming fixture", "stream": true})
	defer stream.Body.Close()
	if stream.StatusCode != 200 || stream.Header.Get("Content-Type") != "text/event-stream" {
		t.Fatalf("unexpected streaming response %d", stream.StatusCode)
	}
	scanner := bufio.NewScanner(stream.Body)
	var delta bool
	for scanner.Scan() {
		if scanner.Text() == "event: delta" {
			delta = true
			break
		}
	}
	if !delta {
		t.Fatal("first text event was missing")
	}
	a.request(t, "DELETE", "/account/api-tokens/"+issued.ID, nil, 204, nil)
	select {
	case <-stopped:
	case <-time.After(4 * time.Second):
		t.Fatal("revocation did not interrupt the pending model request")
	}
}
