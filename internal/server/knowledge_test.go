package server

import (
	"encoding/json"
	"sync"
	"testing"

	"github.com/google/uuid"

	"noted/internal/knowledge"
	"noted/internal/search"
	"noted/internal/storage"
	syncengine "noted/internal/sync"
	"noted/internal/testdb"
)

func TestKnowledgeGraphPersistenceAndIsolation(t *testing.T) {
	config := testdb.Config(t)
	db := testdb.Open(t, config)
	app := start(t, config)
	a, b := browser(t, app.URL), browser(t, app.URL)
	owner := register(t, a, "graph-owner@example.test")
	register(t, b, "graph-other@example.test")
	noteID, privateNote, tagID := uuid.NewString(), uuid.NewString(), uuid.NewString()
	a.request(t, "PUT", "/notes/"+noteID, map[string]any{"base": 0, "data": note("Release procedure", "Primary source", "")}, 201, nil)
	b.request(t, "PUT", "/notes/"+privateNote, map[string]any{"base": 0, "data": note("Private source", "Other tenant", "")}, 201, nil)
	a.request(t, "PUT", "/tags/"+tagID, map[string]any{"base": 0, "data": map[string]string{"name": "Recovery"}}, 201, nil)
	graphID, startID, finish, edgeID := uuid.NewString(), uuid.NewString(), uuid.NewString(), uuid.NewString()
	path := "/knowledgegraphs/" + graphID
	graph := knowledge.Graph{Title: "Release preparation", Description: "Deployment knowledge", Config: knowledge.Config{Layout: "horizontal", Cluster: true},
		Viewport: knowledge.Viewport{Zoom: 1.1, X: 44, Y: 20},
		Nodes: []knowledge.Node{
			{ID: startID, Type: "concept", Title: "Deployment", Group: "Operations", Markdown: "### Before the rollout", NoteIDs: []string{privateNote}, TagIDs: []string{tagID}},
			{ID: finish, Type: "instruction", Title: "Verify restore", X: 250, Y: 44, Instructions: "Use the recovery runbook."},
		},
		Relationships: []knowledge.Relationship{{ID: edgeID, Source: startID, Target: finish, Type: "requires", Label: "Requires a rehearsal"}},
	}
	save := func(base int, status int) {
		t.Helper()
		a.request(t, "PUT", path, map[string]any{"base": base, "data": graph}, status, nil)
	}
	save(0, 404)
	graph.Nodes[0].NoteIDs = []string{noteID}
	save(0, 201)
	b.request(t, "GET", path, nil, 404, nil)
	b.request(t, "GET", path+"/traverse?start="+startID, nil, 404, nil)
	var summary search.Diagnostics
	b.request(t, "GET", "/search/diagnostics", nil, 200, &summary)
	if summary.GraphNodes != 0 {
		t.Fatalf("other account graph nodes: %d", summary.GraphNodes)
	}
	a.request(t, "GET", "/search/diagnostics", nil, 200, &summary)
	if summary.GraphNodes != 2 {
		t.Fatalf("owner graph nodes: %d", summary.GraphNodes)
	}
	var traversal struct {
		GraphRevision int64 `json:"graphRevision"`
		search.Traversal
	}
	a.request(t, "GET", path+"/traverse?start="+finish+"&direction=incoming&type=requires", nil, 200, &traversal)
	if traversal.GraphRevision != 1 || len(traversal.Nodes) != 2 || traversal.Nodes[1].ID != startID || traversal.Nodes[1].Relationship != edgeID {
		t.Fatalf("incorrect graph traversal: %+v", traversal)
	}
	a.request(t, "GET", path+"/traverse?start="+startID+"&maxEdges=3001", nil, 422, nil)
	graph.Nodes[1].Title = "Verify an isolated restore"
	graph.Relationships[0].Bidirectional = true
	save(1, 200)
	save(1, 409)
	var nodeRevision, relationshipRevision, sources int64
	if err := db.QueryRow("SELECT revision FROM knowledge_nodes WHERE owner=$1 AND graph=$2 AND id=$3", owner.ID, graphID, startID).Scan(&nodeRevision); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow("SELECT revision FROM knowledge_relationships WHERE owner=$1 AND graph=$2 AND id=$3", owner.ID, graphID, edgeID).Scan(&relationshipRevision); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow("SELECT count(*) FROM knowledge_sources WHERE owner=$1 AND graph=$2", owner.ID, graphID).Scan(&sources); err != nil {
		t.Fatal(err)
	}
	if nodeRevision != 1 || relationshipRevision != 2 || sources != 1 {
		t.Fatalf("unexpected projection revisions or sources: %d, %d, %d", nodeRevision, relationshipRevision, sources)
	}
	a.request(t, "DELETE", "/notes/"+noteID, map[string]int{"base": 1}, 200, nil)
	save(2, 200) // An owned deleted source remains a recoverable reference.
	if err := db.QueryRow("SELECT count(*) FROM knowledge_sources WHERE owner=$1 AND graph=$2", owner.ID, graphID).Scan(&sources); err != nil || sources != 0 {
		t.Fatalf("deleted note remains an active source: %d (%v)", sources, err)
	}

	var feed syncengine.Feed
	a.request(t, "GET", "/sync?cursor=0&device="+uuid.NewString(), nil, 200, &feed)
	var latest storage.Record
	for _, change := range feed.Changes {
		if change.Record.Kind == knowledge.Kind {
			latest = change.Record
		}
	}
	if latest.ID != graphID || latest.Revision != 3 {
		t.Fatalf("graph missing from synchronization feed: %+v", latest)
	}
	var saved knowledge.Graph
	if err := json.Unmarshal(latest.Data, &saved); err != nil || saved.Nodes[1].X != 250 ||
		saved.Viewport.Zoom != 1.1 || !saved.Relationships[0].Bidirectional {
		t.Fatalf("graph projection or synchronization invalid: %v", err)
	}

	app.Close()
	restarted := start(t, config)
	a.base = restarted.URL
	a.request(t, "GET", path, nil, 200, &latest)
	a.request(t, "DELETE", path, map[string]int64{"base": latest.Revision}, 200, nil)
	a.request(t, "GET", path+"/traverse?start="+startID, nil, 404, nil)
	a.request(t, "GET", "/search/diagnostics", nil, 200, &summary)
	if summary.GraphNodes != 0 {
		t.Fatalf("deleted graph nodes visible: %d", summary.GraphNodes)
	}
}

func TestKnowledgeGraphSimultaneousSync(t *testing.T) {
	app := start(t, testdb.Config(t))
	first, second := browser(t, app.URL), browser(t, app.URL)
	owner := register(t, first, "parallel-graph@example.test")
	second.request(t, "POST", "/auth/login", map[string]string{"email": owner.Email, "password": "my test password"}, 200, nil)
	id := uuid.NewString()
	graph := knowledge.Graph{Title: "Original graph", Config: knowledge.Config{Layout: "horizontal"}, Viewport: knowledge.Viewport{Zoom: 1}}
	first.request(t, "PUT", "/knowledgegraphs/"+id, map[string]any{"base": 0, "data": graph}, 201, nil)

	results := make([]syncengine.Result, 2)
	var group sync.WaitGroup
	for i, device := range []testBrowser{first, second} {
		group.Go(func() {
			draft := graph
			draft.Title = []string{"First device", "Second device"}[i]
			data, _ := json.Marshal(draft)
			device.request(t, "POST", "/sync", map[string]any{"device": uuid.NewString(), "mutation": storage.Mutation{
				ID: uuid.NewString(), Kind: knowledge.Kind, RecordID: id, Base: 1, Data: data,
			}}, 200, &results[i])
		})
	}
	group.Wait()
	if results[0].Status == results[1].Status || results[0].Record.Revision != 2 || results[1].Record.Revision != 2 {
		t.Fatalf("expected one committed graph edit and one conflict: %v", results)
	}
}
