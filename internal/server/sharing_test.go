package server

import (
	"bufio"
	"context"
	"net/http"
	"net/url"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"noted/internal/shares"
)

func TestPublicSharingAndViewerStats(t *testing.T) {
	path := filepath.Join(t.TempDir(), "notes.db")
	app := start(t, path)
	owner, other, guest := browser(t, app.URL), browser(t, app.URL), browser(t, app.URL)
	register(t, owner, "owner@example.test")
	register(t, other, "other@example.test")
	id := uuid.NewString()
	notePath := "/notes/" + id
	payload := note("Service migration", "Private body", "")
	owner.request(t, "PUT", notePath, map[string]any{"base": 0, "data": payload}, 201, nil)

	var status shares.Status
	owner.request(t, "GET", notePath+"/share", nil, 200, &status)
	if status.Enabled || status.URL != "" {
		t.Fatal("new notes must be private")
	}
	guest.request(t, "GET", notePath+"/share", nil, 401, nil)
	other.request(t, "PUT", notePath+"/share", shares.Settings{Mode: "full"}, 404, nil)
	owner.request(t, "PUT", notePath+"/share", shares.Settings{Mode: "title"}, 200, &status)
	publicPath := strings.Replace(urlPath(t, status.URL), "/share/", "/shared/", 1)
	var doc shares.Document
	guest.request(t, "GET", publicPath, nil, 200, &doc)
	if doc.Title != "Service migration" || doc.Body != nil || doc.UpdatedAt != 0 {
		t.Fatal("title-only publication disclosed hidden fields")
	}
	owner.request(t, "PUT", notePath+"/share", shares.Settings{Mode: "full", ShowUpdated: true}, 200, &status)
	doc = shares.Document{}
	guest.request(t, "GET", publicPath, nil, 200, &doc)
	if doc.Body == nil || *doc.Body != "Private body" || doc.UpdatedAt == 0 {
		t.Fatal("shared document did not match the chosen visibility")
	}
	visit := uuid.NewString()
	first, closeFirst := viewer(t, guest, publicPath, visit)
	event(t, first, "presence", "1")
	second, closeSecond := viewer(t, guest, publicPath, uuid.NewString())
	event(t, second, "presence", "2")
	event(t, first, "presence", "2")
	closeSecond()
	event(t, first, "presence", "1")
	reconnection, closeReconnection := viewer(t, guest, publicPath, visit)
	event(t, reconnection, "presence", "1")
	closeReconnection()
	owner.request(t, "GET", notePath+"/share", nil, 200, &status)
	if status.TotalViews != 2 || status.RecentViews != 2 || status.Live != 1 || status.LastViewedAt == 0 {
		t.Fatalf("unexpected viewer stats: %+v", status)
	}
	owner.request(t, "PUT", notePath+"/share", shares.Settings{Mode: "full", Regenerate: true}, 200, &status)
	event(t, first, "unavailable", "revoked")
	closeFirst()
	guest.request(t, "GET", publicPath, nil, 404, nil)
	publicPath = strings.Replace(urlPath(t, status.URL), "/share/", "/shared/", 1)
	guest.request(t, "GET", publicPath, nil, 200, nil)

	status = shares.Status{}
	owner.request(t, "DELETE", notePath+"/share", nil, 200, &status)
	if status.Enabled || status.URL != "" {
		t.Fatal("disabled share still returned a public link")
	}
	guest.request(t, "GET", publicPath, nil, 404, nil)
	owner.request(t, "PUT", notePath+"/share", shares.Settings{Mode: "full"}, 200, &status)
	publicPath = strings.Replace(urlPath(t, status.URL), "/share/", "/shared/", 1)
	payload["state"] = "trash"
	owner.request(t, "PUT", notePath, map[string]any{"base": 1, "data": payload}, 200, nil)
	guest.request(t, "GET", publicPath, nil, 404, nil)
	payload["state"] = "active"
	owner.request(t, "PUT", notePath, map[string]any{"base": 2, "data": payload}, 200, nil)
	guest.request(t, "GET", publicPath, nil, 404, nil)

	app.Close()
	reopened := start(t, path)
	owner.base = reopened.URL
	owner.request(t, "GET", notePath+"/share", nil, 200, &status)
	if status.TotalViews != 2 || status.Live != 0 || status.Enabled {
		t.Fatal("persistent analytics and ephemeral presence were not restored correctly")
	}
}

func urlPath(t *testing.T, value string) string {
	t.Helper()
	u, err := url.Parse(value)
	if err != nil || !strings.HasPrefix(u.Path, "/share/") || !shares.ValidToken(strings.TrimPrefix(u.Path, "/share/")) {
		t.Fatal("invalid public link")
	}
	return u.Path
}

func viewer(t *testing.T, b testBrowser, path, visit string) (*bufio.Scanner, func()) {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
	req, err := http.NewRequestWithContext(ctx, "GET", b.base+"/api/v1"+path+"/events?visit="+visit, nil)
	if err != nil {
		cancel()
		t.Fatal(err)
	}
	res, err := b.client.Do(req)
	if err != nil {
		cancel()
		t.Fatal(err)
	}
	close := func() { cancel(); res.Body.Close() }
	t.Cleanup(close)
	if res.StatusCode != 200 || res.Header.Get("Cache-Control") != "no-store" || res.Header.Get("X-Robots-Tag") == "" {
		t.Fatalf("unexpected stream response: %d", res.StatusCode)
	}
	return bufio.NewScanner(res.Body), close
}

func event(t *testing.T, scanner *bufio.Scanner, name, data string) {
	t.Helper()
	var current string
	for scanner.Scan() {
		line := scanner.Text()
		if strings.HasPrefix(line, "event: ") {
			current = strings.TrimPrefix(line, "event: ")
		}
		if current == name && line == "data: "+data {
			return
		}
	}
	t.Fatalf("missing %s event with value %s: %v", name, data, scanner.Err())
}
