package server

import (
	"net/http"
	"strings"
	"testing"

	"github.com/google/uuid"

	"noted/internal/retrieval"
	"noted/internal/testdb"
)

func TestKnowledgeRetrievalHTTPAuthorization(t *testing.T) {
	app := start(t, testdb.Config(t))
	a, b, guest := browser(t, app.URL), browser(t, app.URL), browser(t, app.URL)
	register(t, a, "author@example.test")
	register(t, b, "reader@example.test")
	id := uuid.NewString()
	a.request(t, "PUT", "/notes/"+id, map[string]any{"base": 0, "data": note("Authorization runbook", "Private fixture source.", "")}, 201, nil)
	request := retrieval.Request{Query: id, Scope: retrieval.Scope{Notes: []string{id}}}
	guest.request(t, "POST", "/retrieval", request, 401, nil)
	b.request(t, "POST", "/retrieval", request, 404, nil)
	var result retrieval.Result
	a.request(t, "POST", "/retrieval", request, 200, &result)
	if len(result.Sources) != 1 || result.Sources[0].ID != id || result.Sources[0].Revision != 1 || result.Diagnostics.Mode != "lexical" {
		t.Fatalf("authorized retrieval: %+v", result)
	}
	request.Config.TopK = 300
	a.request(t, "POST", "/retrieval", request, 422, nil)
	a.request(t, "POST", "/retrieval", map[string]string{"query": strings.Repeat("x", 14<<10)}, 413, nil)
	resp, err := a.client.Post(app.URL+"/api/v1/retrieval", "application/json", strings.NewReader(`{"query":"Authorization runbook"}`))
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("CSRF returned %d", resp.StatusCode)
	}
	a.request(t, "DELETE", "/notes/"+id, map[string]any{"base": 1}, 200, nil)
	a.request(t, "POST", "/retrieval", retrieval.Request{Query: id}, 200, &result)
	if len(result.Sources) != 0 {
		t.Fatalf("retrieval returned deleted note: %+v", result.Sources)
	}
}
