# Release performance

Measured on an AMD64 Linux workstation with an Intel Core i5-9400F (6 cores), 16 GiB class RAM, and Go 1.27.5. Integration benchmarks used disposable PostgreSQL 18 schemas over an SSH loopback forward to the homelab. Browser timings used Playwright Chromium on the workstation with the same test database. In-memory runs used synthetic technical Markdown and deterministic 128-dimensional vectors. No production note contents were used.

## Search and graph traversal

| Entries | Exact p50 / p95 / p99 | BM25 p50 / p95 / p99 | Vector top-20 p50 / p95 / p99 | Index build | Retained heap |
| ---: | --- | --- | --- | ---: | ---: |
| 1,000 | 72 / 114 / 143 ns | 3.18 / 3.70 / 5.83 µs | 129 / 133 / 140 µs | 15.6 ms | 5.3 MB |
| 10,000 | 125 / 198 / 445 ns | 29.2 / 34.5 / 70.5 µs | 1.21 / 1.24 / 1.25 ms | 164 ms | 52.3 MB |
| 100,000 | 168 / 226 / 483 ns | 378 / 406 / 688 µs | 12.7 / 12.8 / 12.8 ms | 1.77 s | 469 MB |

The lexical query uses two terms and returns 20 hits. The concurrent 90% search and 10% update fixture had p95 latencies of 61 µs, 163 µs, and 1.16 ms at the three sizes. The 100,000-vector run captured only 13 samples. Treat its tail as a short-run observation. The retained-heap measurement excludes the fixture source list and is distinct from internal budget estimates. A typed bounded BFS over a 1,000-node, 2,000-relationship graph with 45 reached nodes took 24 µs p50 and 83 µs p95. These are in-memory measurements. Authorization and a PostgreSQL snapshot add work to a production request.

Exact ID lookup averages O(1). Exact vector scoring takes O(n × d) with bounded top-k selection. Bounded graph traversal is O(V + E) for visited nodes and scanned edges. The graph API also constructs an authorized snapshot. See [Architecture](ARCHITECTURE.md) for index lifecycle and configured memory limits. The 100,000-document build deliberately uses a larger fixture budget than a default deployment. The default estimated budgets are 128 MiB for lexical indexes across four resident accounts and 64 MiB for vectors across four slots. These are index budgets, while total process memory also includes request handling, temporary allocations, and caches.

## PostgreSQL and indexing

| Measurement | Result |
| --- | ---: |
| Indexed PostgreSQL note read, mean | 1.20 ms |
| Authenticated note read over loopback HTTP, mean | 3.31 ms |
| Six concurrent authenticated note readers | 0.913 ms/op aggregate throughput, about 1,096 requests/s |
| PostgreSQL open and application handler initialization, existing schema | 131 ms |
| Single worker, 300 one-chunk documents with 384-dimensional fixture vectors, eager index rebuild | 19.51 jobs/s, 461 MB allocated per batch |
| Same fixture with snapshot rebuild on demand | 39.32 jobs/s, 10.7 MB allocated per batch |
| Local all-MiniLM, CPU, 128 short technical passages in batches of eight | 158 passages/s |

The HTTP workload uses one authenticated account and a small note. Concurrent ns/op represents throughput rather than per-request tail latency. The startup measurement includes opening an existing schema and initializing the router, including Argon2id setup. Container scheduling and database migration time are outside that measurement. The worker fixture excludes networked model inference. The real embedding measurement includes loopback inference and response decoding. Local model speed depends on passage length, quantization, and the inference host.

CPU and heap profiles of the benchmark showed that eager full-account vector rebuilds accounted for about 36% of sampled CPU time and most allocations. The worker now commits a new index version and lets the next authorized reader build the corresponding snapshot. Rebuilds can coalesce across several worker completions. Read paths still validate the current generation, source revision, and access restrictions. The first read after a change pays the build cost. Progress polling and retrieval can trigger a rebuild during an active indexing run. CPU and heap profiles were collected locally using Go test binaries. No HTTP profiling endpoint was installed.

## Retrieval evaluation

The real-model evaluation used all-MiniLM with a local llama.cpp server, four synthetic technical queries, 13 notes and nodes, and four independent graphs. Each query had three human-assigned relevant sources. A context budget of 8,192 bytes applied, and hybrid expansion used depth two.

| Mode | Precision@4 | Recall@4 | MRR | Attributed source coverage | Mean latency | Mean context |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Lexical | 0.625 | 0.833 | 1.000 | 0.833 | 22.31 ms | 1,119 bytes |
| Semantic | 0.625 | 0.833 | 1.000 | 0.833 | 39.26 ms | 1,193 bytes |
| Hybrid | 0.688 | 0.917 | 1.000 | 0.917 | 36.34 ms | 2,206 bytes |

This small corpus exercises the release's scope checks, graph paths, ranking, revisions, and lexical fallback. It provides an integration measurement for these examples. Qwen2.5 0.5B also passed model discovery and streaming through the Go OpenAI-compatible adapter. Native Ollama and LM Studio were checked with controlled protocol servers. All live inference was local to the test workstation. [llama.cpp release](https://github.com/ggml-org/llama.cpp/releases/tag/b13382) · [all-MiniLM model](https://ollama.com/library/all-minilm) · [Qwen2.5 model](https://ollama.com/library/qwen2.5:0.5b).

## Browser writing

On a 28,363-byte Go and GFM fixture with a table and 120 checklist sections, 24 source edits took 20.1 ms median and 30.6 ms p95 from input to a second animation frame. Switching to Reading and verifying the table and in-view Go highlighting took 249 ms. These are Playwright interaction timings and include browser scheduling. There is no timing assertion in CI.

## Reproduce with synthetic data

Use a disposable `NOTED_TEST_DATABASE_URL` for integration commands. Save profiles in a private local directory.

```sh
go test ./internal/search -run '^$' -bench 'BenchmarkIndexes|BenchmarkBoundedGraphTraversal' -benchtime=150ms -benchmem
NOTED_BENCH_HEAP=1 go test ./internal/search -run '^TestIndexRetainedHeap$' -v -count=1
go test ./internal/server -run '^$' -bench '^BenchmarkService$' -benchtime=250ms -benchmem
go test ./internal/indexing -run '^$' -bench '^BenchmarkWorkerDrain$' -benchtime=2x -benchmem -o /tmp/noted-indexing.test -cpuprofile /tmp/noted-indexing.cpu -memprofile /tmp/noted-indexing.heap
go tool pprof -top -cum /tmp/noted-indexing.cpu
go tool pprof -top -alloc_space /tmp/noted-indexing.heap
go test ./internal/retrieval -run '^TestRetrievalEvaluation$' -v -count=1
npm --prefix frontend run e2e -- -g 'release visual review'
```

The checked-in retrieval test uses a controlled embedding service with documented synthetic vectors. The live run used the same query corpus against all-MiniLM. The Playwright fixture saves its viewport captures and measured input frame and read-render timings in `frontend/test-results`.
