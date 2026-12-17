package server

import (
	"bytes"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/google/uuid"
	"noted/internal/postgresdb"
	"noted/internal/storage"
	syncengine "noted/internal/sync"
	"noted/internal/testdb"
	"noted/internal/users"
)

type testBrowser struct {
	client *http.Client
	base   string
}

func browser(t testing.TB, base string) testBrowser {
	t.Helper()
	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatal(err)
	}
	return testBrowser{&http.Client{Jar: jar}, base}
}
func (b testBrowser) request(t testing.TB, method, path string, body any, want int, out any) {
	t.Helper()
	var buffer bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&buffer).Encode(body); err != nil {
			t.Fatal(err)
		}
	}
	req, err := http.NewRequest(method, b.base+"/api/v1"+path, &buffer)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("X-Noted-Request", "1")
	req.Header.Set("Content-Type", "application/json")
	response, err := b.client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	content, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatal(err)
	}
	if response.StatusCode != want {
		t.Fatalf("%s %s got %d, want %d: %s", method, path, response.StatusCode, want, content)
	}
	if out != nil {
		if err = json.Unmarshal(content, out); err != nil {
			t.Fatal(err)
		}
	}
}
func register(t testing.TB, b testBrowser, email string) users.User {
	t.Helper()
	var u users.User
	b.request(t, "POST", "/auth/register", map[string]string{"name": "Notes Tester", "email": email, "password": "my test password"}, 201, &u)
	return u
}
func note(title, body, folder string, tags ...string) map[string]any {
	return map[string]any{"title": title, "body": body, "folderId": folder, "tagIds": tags, "state": "active", "favorite": false}
}
func start(t testing.TB, config postgresdb.Config) *httptest.Server {
	t.Helper()
	return startWithGraphConfig(t, config, false)
}
func startWithGraphConfig(t testing.TB, config postgresdb.Config, disableGraphs bool) *httptest.Server {
	t.Helper()
	db := testdb.Open(t, config)
	handler, err := New(t.Context(), db, nil, Config{PublicURL: "http://localhost:8080", Registration: true, DisableKnowledgeGraphs: disableGraphs}, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		db.Close()
		t.Fatal(err)
	}
	app := httptest.NewServer(handler)
	t.Cleanup(func() { app.Close(); db.Close() })
	return app
}
func TestAccountSessionsAndIsolation(t *testing.T) {
	app := start(t, testdb.Config(t))
	a, b, second := browser(t, app.URL), browser(t, app.URL), browser(t, app.URL)
	owner := register(t, a, "alice@example.test")
	register(t, b, "bob@example.test")
	second.request(t, "POST", "/auth/login", map[string]string{"email": owner.Email, "password": "my test password"}, 200, nil)
	req, _ := http.NewRequest("POST", app.URL+"/api/v1/auth/logout", nil)
	resp, err := a.client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 403 {
		t.Fatalf("CSRF returned %d", resp.StatusCode)
	}
	req, _ = http.NewRequest("GET", app.URL+"/api/v1/auth/me", nil)
	req.Header.Set("X-Noted-Account", uuid.NewString())
	resp, err = a.client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 401 {
		t.Fatalf("wrong account header returned %d", resp.StatusCode)
	}
	id := uuid.NewString()
	a.request(t, "PUT", "/notes/"+id, map[string]any{"base": 0, "data": note("Private", "private-content", "")}, 201, nil)
	b.request(t, "GET", "/notes/"+id, nil, 404, nil)
	b.request(t, "DELETE", "/notes/"+id, map[string]any{"base": 1}, 409, nil)
	b.request(t, "GET", "/notes/"+id+"/revisions", nil, 404, nil)
	var results []storage.Record
	b.request(t, "GET", "/search?q=private", nil, 200, &results)
	if len(results) != 0 {
		t.Fatal("search crossed owners")
	}
	a.request(t, "GET", "/search?q=private", nil, 200, &results)
	if len(results) != 1 || results[0].ID != id {
		t.Fatalf("FTS did not return note: %+v", results)
	}
	var active []struct {
		ID      string
		Current bool
	}
	a.request(t, "GET", "/sessions", nil, 200, &active)
	if len(active) != 2 {
		t.Fatal("expected two sessions")
	}
	for _, session := range active {
		if !session.Current {
			a.request(t, "DELETE", "/sessions/"+session.ID, nil, 204, nil)
		}
	}
	second.request(t, "GET", "/auth/me", nil, 401, nil)
	a.request(t, "POST", "/account/password", map[string]string{"current": "my test password", "password": "my newer test password"}, 204, nil)
	a.request(t, "GET", "/auth/me", nil, 200, nil)
	second.request(t, "POST", "/auth/login", map[string]string{"email": owner.Email, "password": "my test password"}, 401, nil)
	second.request(t, "POST", "/auth/login", map[string]string{"email": owner.Email, "password": "my newer test password"}, 200, nil)
	a.request(t, "DELETE", "/sessions", nil, 204, nil)
	a.request(t, "GET", "/auth/me", nil, 401, nil)
	second.request(t, "GET", "/auth/me", nil, 401, nil)
}
func TestNotesFoldersTagsAndPersistence(t *testing.T) {
	config := testdb.Config(t)
	app := start(t, config)
	a := browser(t, app.URL)
	owner := register(t, a, "owner@example.test")
	folder, child, tag, id := uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString()
	write := func(kind, id string, base int, data any, status int) {
		a.request(t, "PUT", "/"+kind+"/"+id, map[string]any{"base": base, "data": data}, status, nil)
	}
	write("folders", folder, 0, map[string]string{"name": "Notebook", "parentId": ""}, 201)
	write("folders", child, 0, map[string]string{"name": "Child", "parentId": folder}, 201)
	write("folders", folder, 1, map[string]string{"name": "Notebook", "parentId": child}, 422)
	write("tags", tag, 0, map[string]string{"name": "garden"}, 201)
	write("notes", id, 0, note("Title", "Original **Markdown**", child, tag), 201)
	write("notes", id, 1, note("Title", "Edited content", child, tag), 200)
	a.request(t, "DELETE", "/tags/"+tag, map[string]any{"base": 1}, 422, nil)
	var history []storage.Record
	a.request(t, "GET", "/notes/"+id+"/revisions", nil, 200, &history)
	if len(history) != 2 || !strings.Contains(string(history[1].Data), "Original **Markdown**") {
		t.Fatalf("bad revision history: %+v", history)
	}
	app.Close()
	restored := start(t, config)
	a.base = restored.URL
	var current storage.Record
	a.request(t, "GET", "/notes/"+id, nil, 200, &current)
	if current.Revision != 2 || !strings.Contains(string(current.Data), "Edited content") {
		t.Fatalf("restart lost note: %+v", current)
	}
	var exported map[string]json.RawMessage
	a.request(t, "GET", "/account/export", nil, 200, &exported)
	if !strings.Contains(string(exported["profile"]), owner.Email) || !strings.Contains(string(exported["notes"]), "Edited content") {
		t.Fatal("incomplete export")
	}
	a.request(t, "DELETE", "/notes/"+id, map[string]any{"base": 2}, 200, nil)
	a.request(t, "GET", "/notes/"+id, nil, 404, nil)
	a.request(t, "GET", "/notes/"+id+"/revisions", nil, 404, nil)
	a.request(t, "DELETE", "/tags/"+tag, map[string]any{"base": 1}, 200, nil)
	a.request(t, "DELETE", "/folders/"+child, map[string]any{"base": 1}, 200, nil)
	a.request(t, "DELETE", "/folders/"+folder, map[string]any{"base": 1}, 200, nil)
	a.request(t, "DELETE", "/account", map[string]string{"password": "my test password"}, 204, nil)
	a.request(t, "GET", "/auth/me", nil, 401, nil)
}
func TestSyncConflictIdempotencyAndDeletion(t *testing.T) {
	config := testdb.Config(t)
	app := start(t, config)
	a := browser(t, app.URL)
	register(t, a, "sync@example.test")
	devices := []string{uuid.NewString(), uuid.NewString()}
	id := uuid.NewString()
	makeMutation := func(base int, body string) map[string]any {
		return map[string]any{"id": uuid.NewString(), "recordId": id, "kind": "notes", "base": base, "data": note("Garden", body, "")}
	}
	push := func(device string, mutation map[string]any) syncengine.Result {
		var result syncengine.Result
		a.request(t, "POST", "/sync", map[string]any{"device": device, "mutation": mutation}, 200, &result)
		return result
	}
	const marker = "permanentdeletefixturezqx"
	db := testdb.Open(t, config)
	stored := func() bool {
		t.Helper()
		var present bool
		err := db.QueryRow(`SELECT EXISTS (SELECT 1 FROM notes WHERE strpos(data::text,$1)>0 OR strpos(search_document::text,$1)>0)
			OR EXISTS (SELECT 1 FROM note_revisions WHERE strpos(data::text,$1)>0)
			OR EXISTS (SELECT 1 FROM change_log WHERE strpos(record::text,$1)>0)
			OR EXISTS (SELECT 1 FROM processed_mutations WHERE strpos(result::text,$1)>0)`, marker).Scan(&present)
		if err != nil {
			t.Fatal(err)
		}
		return present
	}
	create := makeMutation(0, marker)
	first := push(devices[0], create)
	replay := push(devices[0], create)
	if first.Status != "applied" || replay.Record.Revision != first.Record.Revision {
		t.Fatalf("idempotency failed: %+v %+v", first, replay)
	}
	if !stored() {
		t.Fatal("the fixture payload was never stored")
	}
	var feed syncengine.Feed
	a.request(t, "GET", "/sync?device="+devices[1]+"&cursor=0", nil, 200, &feed)
	if len(feed.Changes) != 1 {
		t.Fatalf("expected one change, got %+v", feed)
	}
	responses := make(chan syncengine.Result, 2)
	var wg sync.WaitGroup
	for index, body := range []string{"version a", "version b"} {
		wg.Add(1)
		go func() { defer wg.Done(); responses <- push(devices[index], makeMutation(1, body)) }()
	}
	wg.Wait()
	close(responses)
	outcomes := map[string]int{}
	for result := range responses {
		outcomes[result.Status]++
		if result.Record.Revision != 2 {
			t.Fatal("revision did not advance exactly once")
		}
	}
	if outcomes["applied"] != 1 || outcomes["conflict"] != 1 {
		t.Fatalf("unexpected outcomes: %+v", outcomes)
	}
	deleted := push(devices[0], map[string]any{"id": uuid.NewString(), "recordId": id, "kind": "notes", "base": 2, "delete": true})
	if deleted.Status != "applied" || !deleted.Record.Deleted {
		t.Fatal("expected tombstone")
	}
	if stored() {
		t.Fatal("the deleted payload remained in queryable tables or search data")
	}
	a.request(t, "GET", "/notes/"+id+"/revisions", nil, 404, nil)
	feed = syncengine.Feed{}
	a.request(t, "GET", "/sync?device="+devices[1]+"&cursor=0", nil, 200, &feed)
	if len(feed.Changes) != 3 {
		t.Fatalf("expected three sequences: %+v", feed)
	}
	for _, change := range feed.Changes {
		if !change.Record.Deleted || len(change.Record.Data) > 0 {
			t.Fatal("retained deleted data in sync feed")
		}
	}
	if result := push(devices[0], makeMutation(3, "revive")); result.Status != "conflict" || !result.Record.Deleted {
		t.Fatal("a deleted ID was reused")
	}
}
func TestMigrationSettings(t *testing.T) {
	config := testdb.Config(t)
	for range 2 {
		db := testdb.Open(t, config)
		var version int
		var dirty bool
		if err := db.QueryRow("SELECT version,dirty FROM schema_migrations").Scan(&version, &dirty); err != nil {
			t.Fatal(err)
		}
		if version != postgresdb.SchemaVersion || dirty {
			t.Fatalf("migration version=%d dirty=%t", version, dirty)
		}
	}
}

func TestProductionCookieAndRegistrationPolicy(t *testing.T) {
	db := testdb.Open(t, testdb.Config(t))
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	payload := `{"name":"Jamie","email":"prod@example.test","password":"a long test password"}`
	for _, enabled := range []bool{false, true} {
		handler, err := New(t.Context(), db, nil, Config{PublicURL: "https://noted.offbyhabit.net", Registration: enabled}, log)
		if err != nil {
			t.Fatal(err)
		}
		request := httptest.NewRequest("POST", "https://noted.offbyhabit.net/api/v1/auth/register", strings.NewReader(payload))
		request.Header.Set("Content-Type", "application/json")
		request.Header.Set("X-Noted-Request", "1")
		request.Header.Set("Origin", "https://noted.offbyhabit.net")
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, request)
		if !enabled {
			if response.Code != 403 {
				t.Fatalf("closed registration gave %d", response.Code)
			}
			continue
		}
		if response.Code != 201 {
			t.Fatalf("registration gave %d: %s", response.Code, response.Body.String())
		}
		cookies := response.Result().Cookies()
		if len(cookies) != 1 || cookies[0].Name != "__Host-noted" || !cookies[0].HttpOnly || !cookies[0].Secure || cookies[0].SameSite != http.SameSiteLaxMode || cookies[0].Path != "/" || cookies[0].Domain != "" {
			t.Fatal("production cookie attributes are incorrect")
		}
	}
}
