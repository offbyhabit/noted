package testdb

import (
	"context"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"noted/internal/postgresdb"
)

// Config creates one disposable PostgreSQL schema for an integration test.
func Config(t *testing.T) postgresdb.Config {
	t.Helper()
	address := os.Getenv("NOTED_TEST_DATABASE_URL")
	if address == "" {
		t.Skip("NOTED_TEST_DATABASE_URL selects a disposable PostgreSQL test database")
	}
	parsed, err := url.Parse(address)
	if err != nil || parsed.Scheme != "postgres" && parsed.Scheme != "postgresql" {
		t.Fatal("NOTED_TEST_DATABASE_URL must be a PostgreSQL URL")
	}
	schema := "noted_test_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	admin, err := postgresdb.Connect(t.Context(), address, 1, 1)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := admin.ExecContext(t.Context(), "CREATE SCHEMA "+schema); err != nil {
		admin.Close()
		t.Fatal("unable to create the test database schema")
	}
	t.Cleanup(func() {
		defer admin.Close()
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		if _, err := admin.ExecContext(ctx, "DROP SCHEMA "+schema+" CASCADE"); err != nil {
			t.Error("unable to drop the test database schema")
		}
	})
	query := parsed.Query()
	query.Set("search_path", schema)
	parsed.RawQuery = query.Encode()
	return postgresdb.Config{URL: parsed.String(), MaxOpen: 8, MaxIdle: 2}
}

func Open(t *testing.T, config postgresdb.Config) *postgresdb.Database {
	t.Helper()
	db, err := postgresdb.Open(t.Context(), config)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return db
}
