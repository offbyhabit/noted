package server

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"noted/internal/localai"
	"noted/internal/testdb"
)

func TestProviderAPIRequiresAnAdministratorAndDoesNotExposeCredentials(t *testing.T) {
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer controller-fixture" {
			http.Error(w, "unauthorized", 401)
			return
		}
		if r.URL.Path == "/v1/chat/completions" {
			io.WriteString(w, `{"choices":[{"message":{"role":"assistant","content":"fixture response"}}]}`)
			return
		}
		io.WriteString(w, `{"data":[{"id":"chat-fixture"}]}`)
	}))
	defer provider.Close()
	key := make([]byte, 32)
	rand.Read(key)
	db := testdb.Open(t, testdb.Config(t))
	handler, err := New(t.Context(), db, nil, Config{PublicURL: "http://localhost:8080", Registration: true, LocalAI: localai.Config{
		Enabled: true, Admins: "administrator@example.test", Endpoints: provider.URL, Key: base64.StdEncoding.EncodeToString(key),
	}}, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	app := httptest.NewServer(handler)
	defer app.Close()
	owner, member := browser(t, app.URL), browser(t, app.URL)
	register(t, owner, "administrator@example.test")
	register(t, member, "member@example.test")
	browser(t, app.URL).request(t, "GET", "/local-ai/config", nil, 401, nil)
	var config struct {
		Manage    bool     `json:"manage"`
		Endpoints []string `json:"endpoints"`
	}
	member.request(t, "GET", "/local-ai/config", nil, 200, &config)
	if config.Manage || len(config.Endpoints) != 0 {
		t.Fatal("provider destinations were exposed to a non-administrator")
	}
	path := "/local-ai/providers"
	input := map[string]any{"name": "Local model", "kind": localai.OpenAICompatible, "endpoint": provider.URL,
		"chatModel": "chat-fixture", "contextWindow": 4096, "maxOutput": 128, "temperature": .2, "timeoutSeconds": 15,
		"concurrency": 2, "apiKey": "controller-fixture"}
	member.request(t, "POST", path, input, 403, nil)
	var record localai.Provider
	owner.request(t, "POST", path, input, 201, &record)
	var listed json.RawMessage
	owner.request(t, "GET", path, nil, 200, &listed)
	if !record.CredentialConfigured || strings.Contains(string(listed), "controller-fixture") || strings.Contains(string(listed), "apiKey") {
		t.Fatal("provider responses exposed a credential")
	}
	member.request(t, "GET", path, nil, 403, nil)
	member.request(t, "POST", path+"/"+record.ID+"/health", nil, 403, nil)
	var health localai.Health
	owner.request(t, "POST", path+"/"+record.ID+"/health", nil, 200, &health)
	if !health.ChatModelAvailable {
		t.Fatal("configured chat model was unavailable")
	}
	var chat localai.ChatResult
	owner.request(t, "POST", path+"/"+record.ID+"/chat",
		map[string]any{"messages": []localai.Message{{Role: "user", Content: "Hello"}}}, 200, &chat)
	if chat.Text != "fixture response" {
		t.Fatalf("unexpected inference fixture: %+v", chat)
	}
	owner.request(t, "DELETE", path+"/"+record.ID, nil, 204, nil)
	owner.request(t, "POST", path+"/"+record.ID+"/health", nil, 404, nil)
}
