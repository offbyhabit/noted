package search

import (
	"fmt"
	"os"
	"runtime"
	"slices"
	"strconv"
	"sync/atomic"
	"testing"
	"time"
)

const benchmarkDimensions = 128

func benchmarkDocuments(size int) []Document {
	documents := make([]Document, size)
	for index := range documents {
		team := index % 137
		documents[index] = Document{
			ID: strconv.Itoa(index), Revision: 1,
			Title: fmt.Sprintf("Service rollout unit %d", index),
			Body:  fmt.Sprintf("Retry budget gateway metrics code sync revisions cache query audit worker rollout dashboard batch pipeline team%d service.%d", team, index),
			Tags:  []string{"platform", "release"},
		}
	}
	return documents
}

// Deterministic test data only. No production vectors or inference are used.
func benchmarkVector(index int) []float32 {
	value := make([]float32, benchmarkDimensions)
	state := uint32(index + 1)
	for column := range value {
		state = state*1664525 + 1013904223
		value[column] = float32(int16(state >> 16))
	}
	return value
}

func buildBenchIndexes(tb testing.TB, docs []Document) (*Lexical, *ExactVectors) {
	tb.Helper()
	lexical := NewLexical(2 << 30)
	vectors, err := NewExactVectors(benchmarkDimensions, 1<<30)
	if err != nil {
		tb.Fatal(err)
	}
	for index, doc := range docs {
		if err := lexical.Put(doc); err != nil {
			tb.Fatal(err)
		}
		if err := vectors.Put(doc.ID, benchmarkVector(index)); err != nil {
			tb.Fatal(err)
		}
	}
	return lexical, vectors
}

func timedSamples(b *testing.B, op func()) {
	b.Helper()
	b.ReportAllocs()
	samples := make([]int64, 0, 4096)
	for b.Loop() {
		if len(samples) == cap(samples) {
			op()
			continue
		}
		start := time.Now()
		op()
		samples = append(samples, time.Since(start).Nanoseconds())
	}
	reportLatency(b, samples)
}

func reportLatency(b *testing.B, samples []int64) {
	b.ReportMetric(float64(len(samples)), "samples")
	slices.Sort(samples)
	for _, percentile := range []int{50, 95, 99} {
		b.ReportMetric(float64(samples[(len(samples)-1)*percentile/100]), fmt.Sprintf("p%d-ns", percentile))
	}
}

func BenchmarkIndexes(b *testing.B) {
	for _, size := range []int{1_000, 10_000, 100_000} {
		b.Run(strconv.Itoa(size), func(b *testing.B) {
			docs := benchmarkDocuments(size)
			lexical, vectors := buildBenchIndexes(b, docs)
			query := benchmarkVector(size / 2)
			// Build the prefix dictionary before measuring steady-state search.
			if _, err := lexical.Search(b.Context(), "team41 gateway", Filter{}, 20, 0); err != nil {
				b.Fatal(err)
			}
			b.Run("exact", func(b *testing.B) {
				i := 0
				timedSamples(b, func() {
					if _, found := lexical.Exact(docs[i%size].ID); !found {
						b.Fatal("missing benchmark document")
					}
					i++
				})
			})
			b.Run("lexical", func(b *testing.B) {
				timedSamples(b, func() {
					if _, err := lexical.Search(b.Context(), "team41 gateway", Filter{}, 20, 0); err != nil {
						b.Fatal(err)
					}
				})
			})
			b.Run("vector", func(b *testing.B) {
				timedSamples(b, func() {
					if _, err := vectors.Nearest(b.Context(), query, 20); err != nil {
						b.Fatal(err)
					}
				})
			})
			b.Run("concurrent-90-read-10-write", func(b *testing.B) {
				var operations atomic.Uint64
				var samples [4096]int64
				b.ReportAllocs()
				b.ResetTimer()
				b.RunParallel(func(pb *testing.PB) {
					for pb.Next() {
						step := operations.Add(1)
						sampleIndex := (step - 1) / 8
						sample := step%8 == 1 && sampleIndex < uint64(len(samples))
						var start time.Time
						if sample {
							start = time.Now()
						}
						if step%10 == 0 {
							doc := docs[step%uint64(size)]
							doc.Revision = int64(step)
							if err := lexical.Put(doc); err != nil {
								b.Error(err)
							}
						} else if _, err := lexical.Search(b.Context(), "team41 gateway", Filter{}, 20, 0); err != nil {
							b.Error(err)
						}
						if sample {
							samples[sampleIndex] = time.Since(start).Nanoseconds()
						}
					}
				})
				b.StopTimer()
				reportLatency(b, samples[:min(len(samples), (int(operations.Load())+7)/8)])
			})
			b.Run("build", func(b *testing.B) {
				var lexBytes, vectorBytes int64
				b.ReportAllocs()
				for b.Loop() {
					l, v := buildBenchIndexes(b, docs)
					lexBytes = l.Stats().MemoryBytes
					_, vectorBytes = v.Stats()
				}
				b.ReportMetric(float64(lexBytes), "lexical-bytes")
				b.ReportMetric(float64(vectorBytes), "vector-bytes")
				b.ReportMetric(float64(size)*float64(b.N)/b.Elapsed().Seconds(), "documents/s")
			})
		})
	}
}

// TestIndexRetainedHeap is opt-in so the regular suite does not build the
// 100,000-entry fixture. It measures the heap retained by the two indexes.
func TestIndexRetainedHeap(t *testing.T) {
	if testing.Short() || os.Getenv("NOTED_BENCH_HEAP") != "1" {
		t.Skip("set NOTED_BENCH_HEAP=1 to measure retained search index heap")
	}
	for _, size := range []int{1_000, 10_000, 100_000} {
		docs := benchmarkDocuments(size)
		var before, after runtime.MemStats
		runtime.GC()
		runtime.ReadMemStats(&before)
		lexical, vectors := buildBenchIndexes(t, docs)
		if _, err := lexical.Search(t.Context(), "team41 gateway", Filter{}, 20, 0); err != nil {
			t.Fatal(err)
		}
		runtime.GC()
		runtime.ReadMemStats(&after)
		runtime.KeepAlive(lexical)
		runtime.KeepAlive(vectors)
		runtime.KeepAlive(docs)
		t.Logf("entries=%d retained-heap=%d bytes", size, int64(after.HeapAlloc)-int64(before.HeapAlloc))
	}
}

func BenchmarkBoundedGraphTraversal(b *testing.B) {
	const size = 1000
	nodes := make([]string, size)
	links := make([]GraphLink, 0, size*2)
	for i := range nodes {
		nodes[i] = strconv.Itoa(i)
	}
	for i := range nodes {
		for _, offset := range []int{1, 13} {
			links = append(links, GraphLink{
				ID: fmt.Sprintf("%d-%d", i, offset), Source: nodes[i], Target: nodes[(i+offset)%size], Type: "requires",
			})
		}
	}
	graph := NewGraphIndex(nodes, links)
	options := TraversalOptions{Direction: "outgoing", Strategy: "bfs", Depth: 8, MaxNodes: 300, MaxEdges: 3000}
	timedSamples(b, func() {
		result, err := graph.Traverse(b.Context(), nodes[0], options)
		if err != nil || len(result.Nodes) != 45 {
			b.Fatalf("unexpected traversal size %d: %v", len(result.Nodes), err)
		}
	})
}
