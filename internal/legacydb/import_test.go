package legacydb

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"embed"
	"encoding/base64"
	"encoding/json"
	"io"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"noted/internal/auth"
	"noted/internal/notes"
	"noted/internal/sessions"
	"noted/internal/storage"
	syncengine "noted/internal/sync"
	"noted/internal/testdb"
	"noted/internal/users"
)

//go:embed migrations/*.sql
var sqliteMigrations embed.FS

type fixture struct {
	owner, device, note, publicLink, session string
	body                                     string
	mutation                                 storage.Mutation
}

func makeFixture(t *testing.T, path string) fixture {
	t.Helper()
	sqlite, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer sqlite.Close()
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := sqlite.ExecContext(t.Context(), query, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec("PRAGMA foreign_keys=ON")
	exec("CREATE TABLE migrations(name TEXT PRIMARY KEY)")
	migrations, err := sqliteMigrations.ReadDir("migrations")
	if err != nil {
		t.Fatal(err)
	}
	for _, migration := range migrations {
		code, err := sqliteMigrations.ReadFile("migrations/" + migration.Name())
		if err != nil {
			t.Fatal(err)
		}
		exec(string(code))
		exec("INSERT INTO migrations VALUES (?)", migration.Name())
	}
	encode := func(value any) string {
		raw, err := json.Marshal(value)
		if err != nil {
			t.Fatal(err)
		}
		return string(raw)
	}
	f := fixture{
		owner: uuid.NewString(), device: uuid.NewString(), note: uuid.NewString(),
		publicLink: base64.RawURLEncoding.EncodeToString(bytes.Repeat([]byte{3}, 32)),
		session:    base64.RawURLEncoding.EncodeToString(bytes.Repeat([]byte{4}, 32)),
		body:       "# Migration\n\n| Status | Owner |\n| --- | --- |\n| ✅ | Käthe |\n",
	}
	now := time.Now().UTC().Truncate(time.Millisecond)
	digest := sha256.Sum256([]byte(f.session))
	password, err := auth.Hash("password for the historical fixture")
	if err != nil {
		t.Fatal(err)
	}
	exec("INSERT INTO users VALUES(?,?,?,?,?)", f.owner, "legacy@example.test", "Legacy fixture", password, now.UnixMilli())
	exec("INSERT INTO sessions VALUES(?,?,?,?,?,?)", uuid.NewString(), f.owner, digest[:], "Legacy browser", now.UnixMilli(), now.Add(time.Hour).UnixMilli())
	exec("INSERT INTO devices VALUES(?,?,?,?)", f.owner, f.device, 42, now.UnixMilli())
	parent, child, tag := uuid.NewString(), uuid.NewString(), uuid.NewString()
	folder := func(id, parent string) {
		exec("INSERT INTO folders VALUES(?,?,?,?,?)", f.owner, id, 1, encode(map[string]string{"name": "Fixture", "parentId": parent}), now.UnixMilli())
	}
	folder(parent, "")
	folder(child, parent)
	exec("INSERT INTO tags VALUES(?,?,?,?,?)", f.owner, tag, 1, `{"name":"Fixture tag"}`, now.UnixMilli())
	data := encode(notes.Data{Title: "Legacy title", Body: f.body, FolderID: child, TagIDs: []string{tag}, State: "active"})
	exec("INSERT INTO notes VALUES(?,?,?,?,?)", f.owner, f.note, 1, data, now.UnixMilli())
	exec("INSERT INTO note_revisions VALUES(?,?,?,?,?)", f.owner, f.note, 1, data, now.UnixMilli())
	exec("INSERT INTO note_tags VALUES(?,?,?)", f.owner, f.note, tag)
	mindmap, first, second := uuid.NewString(), uuid.NewString(), uuid.NewString()
	node := func(id string) string {
		return encode(map[string]any{"id": id, "noteId": f.note, "x": 0.0000001, "y": 42, "label": "Fixture node"})
	}
	exec("INSERT INTO mind_maps VALUES(?,?,?,?,?)", f.owner, mindmap, 1, `{"title":"Fixture map"}`, now.UnixMilli())
	exec("INSERT INTO mind_map_nodes VALUES(?,?,?,?)", f.owner, mindmap, first, node(first))
	exec("INSERT INTO mind_map_nodes VALUES(?,?,?,?)", f.owner, mindmap, second, node(second))
	exec("INSERT INTO mind_map_edges VALUES(?,?,?,?,?)", f.owner, mindmap, uuid.NewString(), first, second)
	exec("INSERT INTO user_preferences VALUES(?,?,?,?,?)", f.owner, "appearance", 1, `{"theme":"dark"}`, now.UnixMilli())

	record := storage.Record{Kind: "notes", ID: f.note, Revision: 1, UpdatedAt: now.UnixMilli(), Data: json.RawMessage(data)}
	exec("INSERT INTO change_log VALUES(?,?,?)", 42, f.owner, encode(record))
	f.mutation = storage.Mutation{ID: uuid.NewString(), Kind: "notes", RecordID: f.note, Data: json.RawMessage(data)}
	fingerprint := sha256.Sum256([]byte(encode(f.mutation)))
	exec("INSERT INTO processed_mutations VALUES(?,?,?,?,?)", f.owner, f.device, f.mutation.ID, fingerprint[:],
		encode(syncengine.Result{Status: "applied", Record: record}))
	exec("INSERT INTO tombstones VALUES(?,?,?,?,?)", f.owner, "notes", uuid.NewString(), 2, now.UnixMilli())
	exec("INSERT INTO note_shares VALUES(?,?,?,?,?,?,?,?)", f.owner, f.note, f.publicLink, "full", 1, 3, 1, now.UnixMilli())
	exec("INSERT INTO note_share_visits VALUES(?,?,?,?)", f.owner, f.note, uuid.NewString(), now.UnixMilli())
	return f
}

func TestImportPreservesContentSessionsSharesAndCursors(t *testing.T) {
	config := testdb.Config(t)
	db := testdb.Open(t, config)
	path := filepath.Join(t.TempDir(), "notes.db")
	f := makeFixture(t, path)
	ctx := t.Context()
	if err := Import(ctx, path, config.URL, true, io.Discard); err != nil {
		t.Fatal(err)
	}
	var count int
	if err := db.QueryRow("SELECT count(*) FROM users").Scan(&count); err != nil || count != 0 {
		t.Fatalf("dry-run account count = %d, error = %v", count, err)
	}
	if err := Import(ctx, path, config.URL, false, io.Discard); err != nil {
		t.Fatal(err)
	}
	if err := Import(ctx, path, config.URL, false, io.Discard); err == nil || !strings.Contains(err.Error(), "already contains data") {
		t.Fatal("expected populated target to be rejected")
	}
	user, password, err := users.Credentials(ctx, db, "legacy@example.test")
	if err != nil || user.ID != f.owner || !auth.Verify("password for the historical fixture", password) {
		t.Fatal("legacy password or account ID did not survive")
	}
	identity, err := sessions.Lookup(ctx, db, f.session)
	if err != nil || identity.User.ID != f.owner {
		t.Fatal("an active historical session did not survive")
	}
	var token, body string
	var total int
	var showUpdated bool
	err = db.QueryRow(`SELECT s.token,n.data->>'body',s.total_views,s.show_updated FROM note_shares s
		JOIN notes n ON n.owner=s.owner AND n.id=s.note_id WHERE s.owner=$1 AND s.note_id=$2`, f.owner, f.note).
		Scan(&token, &body, &total, &showUpdated)
	if err != nil || token != f.publicLink || body != f.body || total != 1 || !showUpdated {
		t.Fatal("legacy note content, link, or analytics changed")
	}
	engine := syncengine.Engine{Store: storage.Store{DB: db, Domains: map[string]storage.Domain{"notes": notes.Domain}}}
	if result, err := engine.Push(ctx, f.owner, f.device, f.mutation); err != nil || result.Status != "applied" || result.Record.Revision != 1 {
		t.Fatalf("historical mutation was not idempotent: %v", err)
	}
	var edit notes.Data
	if err := json.Unmarshal(f.mutation.Data, &edit); err != nil {
		t.Fatal(err)
	}
	edit.Body += "\nNew revision."
	raw, err := json.Marshal(edit)
	if err != nil {
		t.Fatal(err)
	}
	result, err := engine.Push(ctx, f.owner, f.device, storage.Mutation{
		ID: uuid.NewString(), Kind: "notes", RecordID: f.note, Base: 1, Data: raw,
	})
	if err != nil || result.Status != "applied" {
		t.Fatalf("new mutation failed: %v", err)
	}
	feed, err := engine.Pull(ctx, f.owner, f.device, 42)
	if err != nil || feed.Cursor != 43 || len(feed.Changes) != 1 || feed.Changes[0].Record.Revision != 2 {
		t.Fatalf("historical cursor did not resume at the next revision: %v", err)
	}
}

func TestFailedImportRollsBackEarlierTables(t *testing.T) {
	config := testdb.Config(t)
	db := testdb.Open(t, config)
	path := filepath.Join(t.TempDir(), "notes.db")
	f := makeFixture(t, path)
	source, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := source.Exec("UPDATE notes SET data=? WHERE id=?", `{"body":"not representable in PostgreSQL JSONB: \u0000","state":"active"}`, f.note); err != nil {
		t.Fatal(err)
	}
	source.Close()
	if err := Import(t.Context(), path, config.URL, false, io.Discard); err == nil || !strings.Contains(err.Error(), "import notes") {
		t.Fatalf("expected protected import error for notes, got %v", err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	var users int
	if err := db.QueryRowContext(ctx, "SELECT count(*) FROM users").Scan(&users); err != nil || users != 0 {
		t.Fatal("partial import was retained")
	}
}
