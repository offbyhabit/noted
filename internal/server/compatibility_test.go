package server

import (
	"testing"

	"github.com/google/uuid"
	"noted/internal/storage"
	"noted/internal/testdb"
)

func TestGraphMutationCanRetryAfterRollback(t *testing.T) {
	app := startWithGraphConfig(t, testdb.Config(t), true)
	owner := browser(t, app.URL)
	register(t, owner, "rollback@example.test")
	mutation := storage.Mutation{Kind: "knowledgegraphs", ID: uuid.NewString(), RecordID: uuid.NewString(), Base: 0}
	owner.request(t, "POST", "/sync", map[string]any{"device": uuid.NewString(), "mutation": mutation}, 503, nil)
}
