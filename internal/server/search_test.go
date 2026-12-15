package server

import (
	"net/url"
	"testing"

	"github.com/google/uuid"
	"noted/internal/search"
	"noted/internal/storage"
	"noted/internal/testdb"
)

func TestSearchRefreshIsolationAndRestart(t *testing.T) {
	config := testdb.Config(t)
	app := start(t, config)
	owner, other := browser(t, app.URL), browser(t, app.URL)
	register(t, owner, "owner@example.test")
	register(t, other, "other@example.test")
	tag, folder, id := uuid.NewString(), uuid.NewString(), uuid.NewString()
	var stats search.Diagnostics
	browser(t, app.URL).request(t, "GET", "/search/diagnostics", nil, 401, nil)
	owner.request(t, "GET", "/search/diagnostics", nil, 200, &stats)
	if stats.Status != "ready" || stats.Documents != 0 {
		t.Fatalf("expected empty index: %+v", stats)
	}
	owner.request(t, "PUT", "/tags/"+tag, map[string]any{"base": 0, "data": map[string]string{"name": "Platinum"}}, 201, nil)
	owner.request(t, "PUT", "/folders/"+folder, map[string]any{"base": 0, "data": map[string]string{"name": "Operations", "parentId": ""}}, 201, nil)
	data := note("Storage lifecycles", "Transactional queue", folder, tag)
	data["favorite"] = true
	owner.request(t, "PUT", "/notes/"+id, map[string]any{"base": 0, "data": data}, 201, nil)
	query := func(b testBrowser, q string, ids ...string) {
		t.Helper()
		var result []storage.Record
		b.request(t, "GET", "/search?q="+q, nil, 200, &result)
		if len(result) != len(ids) {
			t.Fatalf("query %q returned %d records, want %d", q, len(result), len(ids))
		}
		for index, expected := range ids {
			if result[index].ID != expected {
				t.Fatalf("query %q result %d is %s, want %s", q, index, result[index].ID, expected)
			}
		}
	}
	query(owner, "platin", id)
	query(owner, "platin", id)
	query(owner, "platin&folder="+folder+"&tag="+tag+"&favorite=true", id)
	query(owner, "platin&favorite=false")
	query(other, "platin")
	query(other, id)
	owner.request(t, "GET", "/search/diagnostics", nil, 200, &stats)
	if stats.CacheHits < 1 || stats.Terms == 0 || stats.Documents != 1 || stats.PendingChanges != 0 || stats.MemoryBytes <= 0 {
		t.Fatalf("query metrics missing: %+v", stats)
	}
	owner.request(t, "PUT", "/tags/"+tag, map[string]any{"base": 1, "data": map[string]string{"name": "Silver"}}, 200, nil)
	query(owner, "platin")
	query(owner, "silv", id)
	owner.request(t, "GET", "/search?q=queue&offset=10001", nil, 422, nil)
	owner.request(t, "GET", "/search?q=queue&tag=invalid-id", nil, 422, nil)

	app.Close()
	restarted := start(t, config)
	owner.base = restarted.URL
	query(owner, "Storage+"+url.QueryEscape("lifecycles"), id)
	owner.request(t, "GET", "/search/diagnostics", nil, 200, &stats)
	if stats.Documents != 1 || stats.PendingChanges != 0 || stats.RefreshFailures != 0 {
		t.Fatalf("reconstructed index is inconsistent: %+v", stats)
	}
	data["state"] = "trash"
	owner.request(t, "PUT", "/notes/"+id, map[string]any{"base": 1, "data": data}, 200, nil)
	query(owner, "silv")
	data["state"] = "active"
	owner.request(t, "PUT", "/notes/"+id, map[string]any{"base": 2, "data": data}, 200, nil)
	query(owner, "silv", id)
	owner.request(t, "DELETE", "/notes/"+id, map[string]any{"base": 3}, 200, nil)
	query(owner, "silv")
	owner.request(t, "GET", "/search/diagnostics", nil, 200, &stats)
	if stats.Documents != 0 || stats.Terms != 0 {
		t.Fatalf("deleted data remains in index: %+v", stats)
	}
}
