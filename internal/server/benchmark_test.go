package server

import (
	"io"
	"log/slog"
	"net/http"
	"testing"

	"github.com/google/uuid"

	"noted/internal/postgresdb"
	"noted/internal/testdb"
)

func BenchmarkService(b *testing.B) {
	config := testdb.Config(b)
	db := testdb.Open(b, config)
	app := start(b, config)
	client := browser(b, app.URL)
	owner := register(b, client, "latency@example.test")
	id := uuid.NewString()
	client.request(b, "PUT", "/notes/"+id, map[string]any{
		"base": 0, "data": note("Backup runbook", "Validate the checksum before restore.", ""),
	}, 201, nil)

	b.Run("postgres-note", func(b *testing.B) {
		b.ReportAllocs()
		for b.Loop() {
			var revision int64
			if err := db.QueryRowContext(b.Context(), "SELECT revision FROM notes WHERE owner=$1 AND id=$2", owner.ID, id).Scan(&revision); err != nil || revision != 1 {
				b.Fatalf("query failed: %v", err)
			}
		}
	})
	b.Run("authenticated-note-http", func(b *testing.B) {
		b.ReportAllocs()
		for b.Loop() {
			client.request(b, "GET", "/notes/"+id, nil, 200, nil)
		}
	})
	b.Run("concurrent-note-http", func(b *testing.B) {
		b.ReportAllocs()
		b.RunParallel(func(pb *testing.PB) {
			for pb.Next() {
				res, err := client.client.Get(app.URL + "/api/v1/notes/" + id)
				if err != nil {
					b.Error(err)
					return
				}
				_, err = io.Copy(io.Discard, res.Body)
				res.Body.Close()
				if err != nil || res.StatusCode != http.StatusOK {
					b.Errorf("GET note returned %d: %v", res.StatusCode, err)
					return
				}
			}
		})
	})
	b.Run("startup", func(b *testing.B) {
		log := slog.New(slog.NewTextHandler(io.Discard, nil))
		for b.Loop() {
			conn, err := postgresdb.Open(b.Context(), config)
			if err != nil {
				b.Fatal(err)
			}
			_, err = New(b.Context(), conn, nil, Config{PublicURL: "http://localhost:8080"}, log)
			conn.Close()
			if err != nil {
				b.Fatal(err)
			}
		}
	})
}
