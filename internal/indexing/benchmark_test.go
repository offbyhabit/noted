package indexing

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"fmt"
	"testing"

	"github.com/google/uuid"

	"noted/internal/localai"
	"noted/internal/testdb"
)

type benchmarkEmbedder struct{}

func (benchmarkEmbedder) EmbedFor(_ context.Context, _, _ string, _ localai.Settings, texts []string) ([][]float32, error) {
	vectors := make([][]float32, len(texts))
	for i := range vectors {
		vectors[i] = make([]float32, 384)
		vectors[i][0] = 1
	}
	return vectors, nil
}

// BenchmarkWorkerDrain isolates worker and database cost from inference cost.
func BenchmarkWorkerDrain(b *testing.B) {
	const documents = 300
	ctx := b.Context()
	db := testdb.Open(b, testdb.Config(b))
	owner := uuid.NewString()
	if _, err := db.ExecContext(ctx, "INSERT INTO users(id,email,name,password,created_at) VALUES($1,$2,'Fixture','unused',now())", owner, owner+"@example.test"); err != nil {
		b.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO notes(owner,id,revision,data,updated_at)
		SELECT $1,gen_random_uuid(),1,jsonb_build_object('title','Runbook '||i,'body','## Recovery '||i,'state','active'),i
		FROM generate_series(1,$2::integer) i`, owner, documents); err != nil {
		b.Fatal(err)
	}
	key := make([]byte, 32)
	rand.Read(key)
	const endpoint = "http://127.0.0.1:43139"
	providers, err := localai.NewService(db.DB, localai.Config{Enabled: true, Admins: "fixture@example.test",
		Endpoints: endpoint, Key: base64.StdEncoding.EncodeToString(key)})
	if err != nil {
		b.Fatal(err)
	}
	provider, err := providers.Save(ctx, owner, "", localai.Change{Settings: localai.Settings{
		Name: "Benchmark fixture", Kind: localai.OpenAICompatible, Endpoint: endpoint,
		EmbeddingModel: "fixture", ContextWindow: 2048, MaxOutput: 128, TimeoutSeconds: 5, Concurrency: 1,
	}})
	if err != nil {
		b.Fatal(err)
	}
	for b.Loop() {
		b.StopTimer()
		worker := New(db.DB, benchmarkEmbedder{}, nil, 64<<20)
		if err := worker.Configure(ctx, owner, Configuration{Provider: provider.ID, Bytes: 768, Overlap: 40}); err != nil {
			b.Fatal(err)
		}
		if err := worker.Rebuild(ctx, owner); err != nil {
			b.Fatal(err)
		}
		b.StartTimer()
		for i := 0; i < documents; i++ {
			item, err := worker.claim(ctx)
			if err != nil {
				b.Fatal(fmt.Errorf("claim job %d: %w", i, err))
			}
			worker.execute(ctx, item)
		}
		b.StopTimer()
		progress, err := worker.Progress(ctx, owner)
		if err != nil || progress.Vectors != documents || progress.Jobs["done"] != documents {
			b.Fatalf("worker did not complete all fixture jobs: %+v (%v)", progress, err)
		}
		b.StartTimer()
	}
	b.ReportMetric(float64(documents*b.N)/b.Elapsed().Seconds(), "jobs/s")
}
