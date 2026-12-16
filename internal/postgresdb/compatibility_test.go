package postgresdb_test

import (
	"testing"

	"noted/internal/postgresdb"
	"noted/internal/testdb"
)

func TestAdditiveSchemaCompatibility(t *testing.T) {
	config := testdb.Config(t)
	original := testdb.Open(t, config)
	ctx := t.Context()

	if _, err := original.ExecContext(ctx, "UPDATE schema_migrations SET version=2"); err != nil {
		t.Fatal(err)
	}
	rollback, err := postgresdb.Open(ctx, config)
	if err != nil {
		t.Fatal("the rollback release must start against the additive schema:", err)
	}
	defer rollback.Close()
	if err := rollback.Ready(ctx); err != nil {
		t.Fatal(err)
	}
	for _, query := range []string{
		"UPDATE schema_migrations SET dirty=true",
		"UPDATE schema_migrations SET version=3, dirty=false",
	} {
		if _, err := original.ExecContext(ctx, query); err != nil {
			t.Fatal(err)
		}
		if rollback.Ready(ctx) == nil {
			t.Fatal("readiness accepted a dirty or unknown schema")
		}
		if err := postgresdb.Migrate(ctx, config.URL); err == nil {
			t.Fatal("migration accepted a dirty or unknown schema")
		}
	}
}
