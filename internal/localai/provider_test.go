package localai

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func fixtureSettings(endpoint, kind string) Settings {
	return Settings{Name: "Workspace inference", Endpoint: endpoint, Kind: kind, ChatModel: "local-chat", EmbeddingModel: "local-embed",
		ContextWindow: 4096, MaxOutput: 200, Temperature: .3, TimeoutSeconds: 5, Concurrency: 1}
}

func fixtureConnection(t *testing.T, endpoint, kind string) connection {
	t.Helper()
	policy, err := NewPolicy(endpoint)
	if err != nil {
		t.Fatal(err)
	}
	target, err := policy.approvedOrigin(endpoint)
	if err != nil {
		t.Fatal(err)
	}
	return connection{settings: fixtureSettings(endpoint, kind), origin: target.origin, client: policy.client(target)}
}

type fixedResolver []netip.Addr

func (addresses fixedResolver) LookupNetIP(context.Context, string, string) ([]netip.Addr, error) {
	return addresses, nil
}

func TestDestinationPolicyPinsDNSAndRejectsMetadataAndRedirects(t *testing.T) {
	for _, endpoint := range []string{
		"http://169.254.169.254", "https://[fe80::1]", "https://100.100.100.200", "https://[fd00:ec2::254]",
		"https://168.63.129.16", "https://0.0.0.0", "http://1.1.1.1", "http://server.home:11434",
		"http://guest:credential@127.0.0.1:11434", "http://127.0.0.1:11434/v1",
	} {
		if _, err := NewPolicy(endpoint); !errors.Is(err, ErrDestination) {
			t.Fatalf("unsafe endpoint was accepted: %s (%v)", endpoint, err)
		}
	}
	var reads atomic.Int32
	intended := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		reads.Add(1)
		fmt.Fprint(w, `{"data":[]}`)
	}))
	defer intended.Close()
	u, _ := url.Parse(intended.URL)
	named := "http://provider.test:" + u.Port()
	policy, err := NewPolicy(named + "=127.0.0.1")
	if err != nil {
		t.Fatal(err)
	}
	target, _ := policy.approvedOrigin(named)
	policy.resolver = fixedResolver{netip.MustParseAddr("127.0.0.1")}
	c := connection{origin: target.origin, client: policy.client(target)}
	var output map[string]json.RawMessage
	if err := c.json(t.Context(), http.MethodGet, "/v1/models", nil, &output); err != nil || reads.Load() != 1 {
		t.Fatalf("approved DNS pin: %v", err)
	}
	policy.resolver = fixedResolver{netip.MustParseAddr("127.0.0.1"), netip.MustParseAddr("192.168.0.20")}
	if err := c.json(t.Context(), http.MethodGet, "/v1/models", nil, &output); !errors.Is(err, ErrDestination) || reads.Load() != 1 {
		t.Fatalf("mixed or rebound DNS must fail before dialing: %v", err)
	}
	redirect := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, intended.URL+"/v1/models", http.StatusTemporaryRedirect)
	}))
	defer redirect.Close()
	c = fixtureConnection(t, redirect.URL, OpenAICompatible)
	c.token = "redirect-fixture"
	if err := c.json(t.Context(), http.MethodGet, "/v1/models", nil, &output); !errors.Is(err, ErrDestination) || reads.Load() != 1 {
		t.Fatalf("redirect was followed: %v", err)
	}
}

func TestOllamaNativeChatModelsAndEmbeddings(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		input := map[string]json.RawMessage{}
		if r.Method == http.MethodPost && json.NewDecoder(r.Body).Decode(&input) != nil {
			t.Error("invalid provider request")
		}
		switch r.URL.Path {
		case "/api/tags":
			fmt.Fprint(w, `{"models":[{"model":"local-chat"},{"model":"local-embed"}]}`)
		case "/api/show":
			switch string(input["model"]) {
			case `"local-chat"`:
				fmt.Fprint(w, `{"capabilities":["completion"],"model_info":{"general.architecture":"demo","demo.context_length":4096}}`)
			case `"local-embed"`:
				fmt.Fprint(w, `{"capabilities":["embedding"]}`)
			default:
				fmt.Fprint(w, `{"capabilities":["completion"],"remote_host":"https://provider.test"}`)
			}
		case "/api/chat":
			if !strings.Contains(string(input["options"]), `"num_predict":200`) {
				t.Error("missing generation budget")
			}
			if string(input["stream"]) == "true" {
				w.Header().Set("Content-Type", "application/x-ndjson")
				fmt.Fprintln(w, `{"message":{"role":"assistant","content":"hello "},"done":false}`)
				fmt.Fprintln(w, `{"message":{"role":"assistant","content":"local"},"done":true,"done_reason":"stop","prompt_eval_count":7,"eval_count":2}`)
				return
			}
			fmt.Fprint(w, `{"message":{"role":"assistant","content":"hello local"},"done":true}`)
		case "/api/embed":
			if string(input["truncate"]) != "false" {
				t.Error("provider was allowed to truncate embedding content")
			}
			fmt.Fprint(w, `{"embeddings":[[1,0],[0,2]]}`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	provider := ollama{fixtureConnection(t, server.URL, Ollama)}
	models, err := provider.Models(t.Context())
	if err != nil || len(models) != 2 || models[0].Capability != "chat" || models[0].ContextWindow != 4096 ||
		models[1].Capability != "embedding" {
		t.Fatalf("capabilities: %v (%v)", models, err)
	}
	messages := []Message{{Role: "user", Content: "Say hello."}}
	var deltas []string
	chat, err := provider.Chat(t.Context(), messages, func(text string) error { deltas = append(deltas, text); return nil })
	if err != nil || chat.Text != "hello local" || chat.Usage.Output != 2 || !reflect.DeepEqual(deltas, []string{"hello ", "local"}) {
		t.Fatalf("stream: %+v, %v (%v)", chat, deltas, err)
	}
	chat, err = provider.Chat(t.Context(), messages, nil)
	if err != nil || chat.Text != "hello local" {
		t.Fatalf("completion: %+v (%v)", chat, err)
	}
	vectors, err := provider.Embed(t.Context(), []string{"one", "two"})
	if err != nil || !reflect.DeepEqual(vectors, [][]float32{{1, 0}, {0, 2}}) {
		t.Fatalf("embeddings: %v (%v)", vectors, err)
	}
	provider.settings.ChatModel = "remote-model-alias"
	if _, err := provider.Chat(t.Context(), messages, nil); !errors.Is(err, ErrDestination) {
		t.Fatalf("cloud-backed model accepted: %v", err)
	}
}

func TestLMStudioAndOpenAICompatibleProtocols(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer protocol-fixture" {
			w.WriteHeader(401)
			return
		}
		switch r.URL.Path {
		case "/api/v1/models":
			fmt.Fprint(w, `{"models":[{"key":"local-chat","display_name":"Local chat","type":"llm","max_context_length":4096},{"key":"local-embed","display_name":"Local embed","type":"embedding","max_context_length":2048}]}`)
		case "/v1/models":
			fmt.Fprint(w, `{"data":[{"id":"local-chat"}]}`)
		case "/v1/chat/completions":
			request := map[string]json.RawMessage{}
			_ = json.NewDecoder(r.Body).Decode(&request)
			if string(request["max_tokens"]) != "200" {
				t.Error("missing model limit")
			}
			if string(request["stream"]) == "true" {
				w.Header().Set("Content-Type", "text/event-stream")
				fmt.Fprint(w, ": keep-alive\r\n\r\ndata: {\"choices\":[{\"delta\":{\"content\":\"first\"},\n")
				fmt.Fprint(w, "data: \"finish_reason\":null}]}\n\ndata: {\"choices\":[{\"delta\":{},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n")
				return
			}
			fmt.Fprint(w, `{"choices":[{"message":{"role":"assistant","content":"first"},"finish_reason":"stop"}],"usage":{"prompt_tokens":2,"completion_tokens":1}}`)
		case "/v1/embeddings":
			fmt.Fprint(w, `{"data":[{"index":1,"embedding":[0,1]},{"index":0,"embedding":[1,0]}]}`)
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	for _, kind := range []string{LMStudio, OpenAICompatible} {
		c := fixtureConnection(t, server.URL, kind)
		c.token = "protocol-fixture"
		provider := compatible{c}
		models, err := provider.Models(t.Context())
		expected := "chat"
		if kind == OpenAICompatible {
			expected = "unknown"
		}
		if err != nil || len(models) == 0 || models[0].Capability != expected {
			t.Fatalf("%s models: %v (%v)", kind, models, err)
		}
		messages := []Message{{Role: "user", Content: "First word."}}
		var output string
		result, err := provider.Chat(t.Context(), messages, func(text string) error { output += text; return nil })
		if err != nil || result.Text != "first" || output != "first" || result.FinishReason != "stop" {
			t.Fatalf("%s stream: %+v (%v)", kind, result, err)
		}
		result, err = provider.Chat(t.Context(), messages, nil)
		if err != nil || result.Text != "first" || result.Usage.Prompt != 2 {
			t.Fatalf("%s completion: %+v (%v)", kind, result, err)
		}
		vectors, err := provider.Embed(t.Context(), []string{"one", "two"})
		if err != nil || !reflect.DeepEqual(vectors, [][]float32{{1, 0}, {0, 1}}) {
			t.Fatalf("%s embeddings: %v (%v)", kind, vectors, err)
		}
	}
}

func TestProviderCancellationTimeoutAndResponseLimits(t *testing.T) {
	canceled := make(chan struct{}, 2)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/oversized":
			w.Header().Set("Content-Length", fmt.Sprint(maxResponse+1))
			w.WriteHeader(200)
		case "/invalid":
			fmt.Fprint(w, `{"broken":`)
		case "/v1/chat/completions":
			_, _ = io.Copy(io.Discard, r.Body)
			fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"first\"}}]}\n\n")
			w.(http.Flusher).Flush()
			<-r.Context().Done()
			canceled <- struct{}{}
		default:
			<-r.Context().Done()
		}
	}))
	defer server.Close()
	c := fixtureConnection(t, server.URL, OpenAICompatible)
	for _, path := range []string{"/oversized", "/invalid"} {
		var payload any
		if err := c.json(t.Context(), http.MethodGet, path, nil, &payload); !errors.Is(err, ErrResponse) {
			t.Fatalf("%s: %v", path, err)
		}
	}
	ctx, cancel := context.WithTimeout(t.Context(), 40*time.Millisecond)
	if _, err := c.send(ctx, http.MethodGet, "/timeout", nil); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("timeout: %v", err)
	}
	cancel()
	ctx, cancel = context.WithCancel(t.Context())
	defer cancel()
	provider := compatible{c}
	_, err := provider.Chat(ctx, []Message{{Role: "user", Content: "First word."}}, func(string) error { cancel(); return nil })
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("cancelled generation: %v", err)
	}
	select {
	case <-canceled:
	case <-time.After(2 * time.Second):
		t.Fatal("cancellation was not delivered to the inference server")
	}
	if _, err := readSSE(t.Context(), newStream(strings.NewReader("data: {\"choices\":[] }\n\n")), func(string) error { return nil }); !errors.Is(err, ErrResponse) {
		t.Fatalf("truncated stream must fail: %v", err)
	}
}
