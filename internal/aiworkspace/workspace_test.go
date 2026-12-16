package aiworkspace

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"noted/internal/localai"
	"noted/internal/retrieval"
	"noted/internal/search"
	"noted/internal/testdb"
)

func TestLocalConversationsAndExactPrompt(t *testing.T) {
	config := testdb.Config(t)
	db := testdb.Open(t, config)
	ctx := t.Context()
	owner, other := uuid.NewString(), uuid.NewString()
	for _, id := range []string{owner, other} {
		if _, err := db.ExecContext(ctx, `INSERT INTO users(id,email,name,password,created_at)
			VALUES($1,$2,'AI fixture','unused',now())`, id, id+"@example.test"); err != nil {
			t.Fatal(err)
		}
	}
	noteID := uuid.NewString()
	if _, err := db.ExecContext(ctx, `INSERT INTO notes(owner,id,revision,updated_at,data)
		VALUES($1,$2,1,0,'{"title":"Recovery runbook","body":"Verify WAL before promotion.","state":"active"}')`, owner, noteID); err != nil {
		t.Fatal(err)
	}
	var mu sync.Mutex
	var last []localai.Message
	closed := make(chan struct{})
	nowStreaming := make(chan struct{})
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/models":
			fmt.Fprint(w, `{"data":[{"id":"fixture-chat"},{"id":"fixture-other"}]}`)
		case "/v1/chat/completions":
			var request struct {
				Messages []localai.Message
				Model    string
			}
			if json.NewDecoder(r.Body).Decode(&request) != nil || request.Model != "fixture-other" || len(request.Messages) < 2 {
				http.Error(w, "invalid fixture request", 422)
				return
			}
			mu.Lock()
			last = request.Messages
			mu.Unlock()
			w.Header().Set("Content-Type", "text/event-stream")
			if strings.Contains(lastMessage(request.Messages), "slow response") {
				fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"Partial answer\"}}]}\n\n")
				w.(http.Flusher).Flush()
				close(nowStreaming)
				<-r.Context().Done()
				close(closed)
				return
			}
			fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"Verified **recovery**\"}}]}\n\ndata: [DONE]\n\n")
		default:
			http.NotFound(w, r)
		}
	}))
	defer provider.Close()
	key := make([]byte, 32)
	rand.Read(key)
	providers, err := localai.NewService(db.DB, localai.Config{Enabled: true, Admins: "fixture@example.test",
		Endpoints: provider.URL, Key: base64.StdEncoding.EncodeToString(key)})
	if err != nil {
		t.Fatal(err)
	}
	current, err := providers.Save(ctx, owner, "", localai.Change{Settings: localai.Settings{Name: "Workspace fixture", Kind: localai.OpenAICompatible,
		Endpoint: provider.URL, ChatModel: "fixture-chat", ContextWindow: 4096, MaxOutput: 512, TimeoutSeconds: 12, Concurrency: 2}})
	if err != nil {
		t.Fatal(err)
	}
	retriever := retrieval.New(db.DB, search.New(db.DB, search.Config{}), nil, true)
	service := New(db.DB, retriever, providers)
	conv, err := service.Create(ctx, owner)
	if err != nil {
		t.Fatal(err)
	}
	request := Request{RequestID: uuid.NewString(), Text: "Recovery runbook", Selection: Selection{Knowledge: true, Provider: current.ID,
		Model: "fixture-other", Scope: retrieval.Scope{Notes: []string{noteID}}}}
	withoutModel := request
	withoutModel.Provider = ""
	noProvider := New(db.DB, retriever, nil)
	preview, err := noProvider.Preview(ctx, owner, withoutModel)
	if err != nil || len(preview.Context.Sources) != 1 || preview.Context.Sources[0].ID != noteID {
		t.Fatalf("retrieval without model: %+v (%v)", preview, err)
	}
	preview, err = service.Preview(ctx, owner, request)
	if err != nil || preview.Model != "fixture-other" || !strings.Contains(lastMessage(preview.Prompt), "Verify WAL") {
		t.Fatalf("exact prompt preview: %+v (%v)", preview, err)
	}
	emit := func(string, any) error { return nil }
	if err := service.Generate(ctx, owner, conv.ID, request, emit); err != nil {
		t.Fatal(err)
	}
	mu.Lock()
	same := reflect.DeepEqual(preview.Prompt, last)
	mu.Unlock()
	if !same {
		t.Fatal("prompt preview differed from model input")
	}
	if err := service.Generate(ctx, owner, conv.ID, request, emit); !errors.Is(err, ErrConflict) {
		t.Fatalf("replayed request did not conflict: %v", err)
	}
	if _, err := service.Detail(ctx, other, conv.ID); !errors.Is(err, ErrMissing) {
		t.Fatalf("cross-account detail: %v", err)
	}
	if err := service.Delete(ctx, other, conv.ID); !errors.Is(err, ErrMissing) {
		t.Fatalf("cross-account deletion: %v", err)
	}
	restart := testdb.Open(t, config)
	service = New(restart.DB, retriever, providers)
	result, err := service.Detail(ctx, owner, conv.ID)
	if err != nil || len(result.Messages) != 2 || result.Messages[1].State != "complete" || result.Messages[1].Text != "Verified **recovery**" ||
		result.Messages[1].Context.Sources[0].Markdown != "" || result.Messages[1].Context.Sources[0].ID != noteID {
		t.Fatalf("history after database reopen: %+v (%v)", result, err)
	}
	regeneration := request
	regeneration.Text, regeneration.RetryID, regeneration.RequestID = "", request.RequestID, uuid.NewString()
	if err := service.Generate(ctx, owner, conv.ID, regeneration, emit); err != nil {
		t.Fatal(err)
	}
	result, err = service.Detail(ctx, owner, conv.ID)
	if err != nil || len(result.Messages) != 3 || result.Messages[2].State != "complete" {
		t.Fatalf("regeneration did not retain the existing reply: %+v (%v)", result, err)
	}
	slow := request
	slow.Text, slow.RequestID, slow.Knowledge = "slow response", uuid.NewString(), false
	active, cancel := context.WithCancel(ctx)
	defer cancel()
	received := make(chan struct{})
	finished := make(chan error, 1)
	go func() {
		finished <- service.Generate(active, owner, conv.ID, slow, func(event string, _ any) error {
			if event == "delta" {
				close(received)
			}
			return nil
		})
	}()
	for _, channel := range []chan struct{}{nowStreaming, received} {
		select {
		case <-channel:
		case err := <-finished:
			t.Fatalf("generation failed before cancellation: %v", err)
		case <-time.After(5 * time.Second):
			t.Fatal("timed out starting the fixture stream")
		}
	}
	if err := service.Delete(ctx, owner, conv.ID); !errors.Is(err, ErrConflict) {
		t.Fatalf("active conversation deletion: %v", err)
	}
	cancel()
	select {
	case <-closed:
	case <-time.After(5 * time.Second):
		t.Fatal("cancellation did not propagate to the provider")
	}
	if err := <-finished; !errors.Is(err, context.Canceled) {
		t.Fatalf("cancellation response: %v", err)
	}
	result, err = service.Detail(ctx, owner, conv.ID)
	if err != nil || len(result.Messages) != 5 || result.Messages[4].State != "stopped" || result.Messages[4].Text != "Partial answer" {
		t.Fatalf("partial generation was not persisted: %+v (%v)", result, err)
	}
	if err := service.Delete(ctx, owner, conv.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := service.Detail(ctx, owner, conv.ID); !errors.Is(err, ErrMissing) {
		t.Fatal("conversation was not deleted")
	}
}

func lastMessage(messages []localai.Message) string { return messages[len(messages)-1].Content }
