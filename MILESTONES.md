# Milestones

Resume at the first milestone without a verified production deployment. Apply the acceptance criteria in [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) before advancing.

## M0 · Repository audit and automated deployment

**Deployed and verified.** The repository started clean at [`4a7f06d`](https://github.com/offbyhabit/noted/commit/4a7f06d3e6b367b24d77542c355ead48d47cebce), the existing [healthy Silicon deployment](https://offbyhabit.net/deployments/5cce58f3-c3a0-4521-9a53-646fe50b9678). Before M0, GitHub Actions had no workflows.

- Baseline Go tests, race detector, vet, and govulncheck passed. TypeScript, four frontend unit tests, npm audit, the frontend build, and nine Playwright tests passed. Vite reports pre-existing large chunks for Markdown and mind map layout.
- Added candidate test and security gates, digest-pinned container base images, a health-aware container persistence test, and a local operator command for provisioning the isolated release smoke account.
- Reviewed application boundaries in [ARCHITECTURE.md](ARCHITECTURE.md). No schema or API changes for M0.
- Tested the operator command and authenticated smoke workflow against an isolated local application with registration closed. The Go tests, race detector, vet, and govulncheck passed again with the command added.
- The initial Alpine runtime scan flagged high-severity BusyBox and OpenSSL findings. The correction uses the static Go binary in a minimal runtime image. Its built-in health command retains the database readiness check.
- The first successful image scan coincided with a browser test timing failure. The guest received link revocation before the owner received the replacement link. The test now waits for the owner's confirmation and still verifies revocation and the replacement URL.
- The final application release [`3f25aa9631572cfc7bda5cabd314b3c7dd76a4bf`](https://github.com/offbyhabit/noted/commit/3f25aa9631572cfc7bda5cabd314b3c7dd76a4bf) passed [GitHub Actions](https://github.com/offbyhabit/noted/actions/runs/49406475904), including nine Playwright scenarios, secret scanning, Docker Compose validation, the container persistence check, and the high and critical image scan. The AMD64 image ran in tests. The ARM64 image built successfully.
- A fresh production SQLite backup passed integrity and foreign-key checks after an isolated restore. An isolated rollback rehearsal preserved a session and note when replacing the new runtime image with the previous production image.
- The `main` push triggered the [Silicon deployment](https://offbyhabit.net/deployments/03c21a65-0117-4949-bb9e-32865d9d4ca0), which reached Healthy. The running container reported the exact verified SHA. The public landing page and readiness probe passed.
- The public proxy accepted the authenticated release smoke after the client identified itself explicitly. Production registration stayed closed. The dedicated account signed in, wrote and read a Markdown fixture through sync, confirmed the note was private, removed it, and signed out.
- Candidate promotion is an operator step that checks GitHub Actions before pushing to `main`. Silicon performs the rollout automatically.
- The smoke-client and evidence follow-up [`15f7ddf`](https://github.com/offbyhabit/noted/commit/15f7ddfb94b31ae5f1bb469d8636205c55f916b2) passed [CI](https://github.com/offbyhabit/noted/actions/runs/49407620709), reached [Healthy in Silicon](https://offbyhabit.net/deployments/e453bd5b-6b8d-46b6-9ef2-12216a06042f), and passed the authenticated smoke again.

## M0.1 · Markdown editor and rendering

**Deployed and verified.** Browser inspection reproduced raw table syntax and task markers in Live, missing Dockerfile colors in Read, and absent code actions. CodeMirror had used its base CommonMark parser. The original shared highlighter loaded a limited grammar set, and the editor never projected tables as semantic blocks.

- The shared, sanitized renderer serves Live components, readings, split previews, and public shares. Shiki loads local grammars on demand. Code block copy and line-number controls preserve indentation. GFM tables use semantic elements and scroll when wide.
- CodeMirror maintains Markdown as source across every mode. Live uses syntax tree widgets, Split has optional linked scrolling, and Read preserves the editable session's history. Table controls modify the underlying Markdown in an undoable transaction. Nested tables remain readable and editable in Source and Split.
- The browser fixtures cover 18 grammars, GFM alignment and escapes, spreadsheet paste, table undo and redo, persistence, toolbar operations, editable tasks, public rendering, and blocked script links. Existing synchronization and account tests continue to run.
- Inspected desktop dark and 390px light previews at native viewport size and verified linked scrolling. The initial Markdown JS artifact decreased from 1,227 kB to about 1,082 kB before gzip. Several grammars and diagram engines remain large lazy chunks.
- In one local Chromium comparison on a Core i5-9400F, input plus two animation frames on a 126,290-byte Split-mode note fell from 247 ms median and 311 ms p95 to 25 ms median and 34 ms p95 across 20 insertions. The preview waits briefly for a pause before reparsing, and every insertion was verified in the saved Markdown.
- Live renders top-level tables and fences away from the cursor. It keeps the Markdown source available for deeply nested or oversized blocks. Code above the syntax highlighting budget remains copyable as plain text.
- Release [`e11ca7884f6712a38a1cc6f6c494df8f007a367b`](https://github.com/offbyhabit/noted/commit/e11ca7884f6712a38a1cc6f6c494df8f007a367b) passed [GitHub Actions](https://github.com/offbyhabit/noted/actions/runs/49412713179), including all 12 browser tests, six frontend unit tests, Go race and vulnerability checks, secret scanning, and container persistence and vulnerability checks.
- The push to `main` triggered the [healthy Silicon deployment](https://offbyhabit.net/deployments/3109ff22-74c9-47b2-bef5-42104d830656). The running container reported the verified SHA. The dedicated account passed the standard authenticated check. Production Playwright verified the rendered table, highlighted Go, task sync, a read-only public share, and fixture cleanup with link revocation.

## M1 · PostgreSQL persistence

**Deployed and verified.** The application uses pgx and GORM against PostgreSQL. Versioned migrations define relational ownership, JSONB payloads, and an indexed temporary search implementation. Account locks and counters serialize change sequence assignment through commit.

- Go tests, race detection, vet, govulncheck, six frontend unit tests, and 12 browser scenarios passed against isolated PostgreSQL.
- Importer integration tests verified rollback on a bad source row, active session compatibility, original Markdown, public links, analytics, idempotency, and resuming from an existing client cursor. The concurrency test covered an independent account, a rolled-back change, and consecutive committed sequences.
- A production SQLite backup passed integrity and foreign-key checks and restored into an isolated directory. Its detached copy then passed the dry run and a committed import into an isolated PostgreSQL database.
- The stock PostgreSQL images flagged high or critical findings. The release uses the Alpine-based image with the pinned Alpine `su-exec` package. The application, database, and migration tool images passed their high and critical scans.
- The release [`9b5a63e5b481e5a027feb0e7c1ced24dd0bc2972`](https://github.com/offbyhabit/noted/commit/9b5a63e5b481e5a027feb0e7c1ced24dd0bc2972) passed [GitHub Actions](https://github.com/offbyhabit/noted/actions/runs/49628261534). The production SQLite app was stopped through Silicon before the final verified snapshot, dry run, and transactional import. The original SQLite volume and final snapshot are retained.
- The [automatic Silicon deployment](https://offbyhabit.net/deployments/857cdb6d-515d-4649-a569-6374e0e29f7c) reached Healthy. The production container reported the exact SHA and an active connection using the ordinary noted role. The PostgreSQL service uses a persistent Docker volume and the Silicon environment network.
- A production PostgreSQL dump restored into an isolated database. Post-deployment checks verified authentication, readiness, indexed search, Markdown, sync, sharing analytics, fixture cleanup, and share revocation.

The evidence follow-up [`8a092e7`](https://github.com/offbyhabit/noted/commit/8a092e79184609dac24faff55ffdc6e84a4066e3) passed [CI](https://github.com/offbyhabit/noted/actions/runs/49630302730), reached [Healthy in Silicon](https://offbyhabit.net/deployments/27e89707-3621-49ae-829e-a7fa71764f5a), and passed the authenticated smoke again.

## M2 · Native Go search

**Deployed and verified.** Native weighted BM25 serves active note search through the existing API. It indexes titles, Markdown, and tag names, preserves technical identifiers, and supports exact matches, prefixes, pagination, and folder, tag, and favorite filters. The command palette prioritizes server-ranked results and retains cached note search for offline use.

- Index refresh consumes the committed per-account synchronization log inside a read-only repeatable-read transaction. Search revalidates the owner, active state, and revision against PostgreSQL before returning records. There is no database migration. The previous PostgreSQL text index is retained for compatible rollback.
- Account-scoped indexes evict idle partitions at capacity, reconstruct from PostgreSQL, and invalidate their bounded ranking caches after relevant changes. **Settings → Search** reports index size, memory budget, query latency, cache activity, pending changes, and refresh failures.
- PostgreSQL regression tests cover cache invalidation on tag rename, trash and restore, permanent deletion, restart reconstruction, account isolation, and authoritative stale-revision rejection. Index tests cover exact identifier namespaces, deterministic cosine results, and memory and residency limits.
- Exact vectors and graph, node, and chunk identifier namespaces are available as native Go primitives. Active production search has no embedding or knowledge graph index yet. The per-workspace default estimate is 32 MiB. A larger collection may require a larger budget. Browsing and editing remain available when a workspace exceeds its search budget.

- The release [`b4f9b14438b178f6d2189dc04cf811650629985e`](https://github.com/offbyhabit/noted/commit/b4f9b14438b178f6d2189dc04cf811650629985e) passed [GitHub Actions](https://github.com/offbyhabit/noted/actions/runs/49634422909). Go tests against PostgreSQL, race detection, vet, govulncheck, TypeScript, six frontend unit tests, npm audit, and all 12 Playwright scenarios passed. CI validated Compose, built the production images, verified persistence and an isolated restore, scanned repository history for secrets, and passed high and critical image vulnerability checks.
- Inspected Search Diagnostics at 1440 × 900 in dark mode and 390 × 844 in light mode. The browser test required an existing fixture account to stay within the normal authentication rate limit.
- The verified `main` promotion triggered the [healthy Silicon deployment](https://offbyhabit.net/deployments/4c304f32-c6db-49de-8695-433ce6df7148). The running container reported the exact SHA. The authenticated API and browser checks verified Unicode and prefix search, private diagnostics, Markdown, task synchronization, public sharing analytics, and removal of deleted fixtures from search.

### Native index benchmarks

The fixture uses short synthetic technical notes with distinct service identifiers, 137 team terms, shared tags, and one deterministic normalized 128-dimensional vector per entry. The lexical query is `team41 gateway` and returns at most 20 entries. Vector search retrieves 20 exact neighbors. The concurrent benchmark uses six workers with 90% searches and 10% revision updates on existing terms. PostgreSQL, HTTP, and caches are outside these measurements.

Commands run on Linux AMD64 with Go 1.27.5, six logical CPUs on an Intel Core i5-9400F, and 15.5 GiB of RAM.

```sh
go test -run '^$' -bench '^BenchmarkIndexes$' -benchtime=1s -count=1 ./internal/search
NOTED_BENCH_HEAP=1 go test -run '^TestIndexRetainedHeap$' -v ./internal/search
```

| Entries | Operation | p50 | p95 | p99 | Allocations/op | Bytes/op |
| ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 1,000 | Exact ID | 73 ns | 177 ns | 263 ns | 0 | 0 |
| 1,000 | Lexical | 3.04 µs | 3.64 µs | 7.15 µs | 10 | 760 |
| 1,000 | Vector | 127 µs | 134 µs | 142 µs | 3 | 1,016 |
| 1,000 | Concurrent | 3.29 µs | 59.8 µs | 125 µs | 15 | 963 |
| 10,000 | Exact ID | 137 ns | 235 ns | 507 ns | 0 | 0 |
| 10,000 | Lexical | 29.6 µs | 39.8 µs | 74.5 µs | 23 | 16,288 |
| 10,000 | Vector | 1.27 ms | 1.41 ms | 1.95 ms | 3 | 1,016 |
| 10,000 | Concurrent | 32.3 µs | 352 µs | 1.26 ms | 26 | 14,941 |
| 100,000 | Exact ID | 188 ns | 302 ns | 511 ns | 0 | 0 |
| 100,000 | Lexical | 420 µs | 491 µs | 656 µs | 32 | 124,672 |
| 100,000 | Vector | 13.1 ms | 13.7 ms | 14.6 ms | 3 | 1,016 |
| 100,000 | Concurrent | 610 µs | 2.76 ms | 5.74 ms | 34 | 112,494 |

| Entries | Build time | Entries/s | Lexical estimate | Vector estimate | Combined retained Go heap | Build allocations |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1,000 | 22.0 ms | 45,409 | 5.38 MiB | 0.61 MiB | 5.07 MiB | 65,836 |
| 10,000 | 219 ms | 45,734 | 53.9 MiB | 9.20 MiB | 49.8 MiB | 653,549 |
| 100,000 | 2.07 s | 48,411 | 540 MiB | 75.6 MiB | 447 MiB | 6,515,651 |

Latency percentiles use up to 4,096 observations per operation, with every eighth operation sampled under concurrency. The 100,000-entry vector run had 91 samples, so its tail figure is approximate. Heap measurements compare live Go allocations after garbage collection around both indexes, including the lexical dictionary. Real Markdown corpora, memory limits, and concurrent write patterns will produce different results.

## M3 · Semantic knowledge graphs

**Deployed and verified.** Graphs use the workspace synchronization protocol and revision conflict handling. PostgreSQL stores graph records and independent node, relationship, source, tag, configuration, and layout rows. The React Flow editor supports typed relationships, Markdown rendering, note links, grouping, import and export, mind map conversion, and a graph explorer with bounded traversal.

- The compatibility release [`46897003d59ed18b5af9b2bc1d4c6161b551287e`](https://github.com/offbyhabit/noted/commit/46897003d59ed18b5af9b2bc1d4c6161b551287e) passed [GitHub Actions](https://github.com/offbyhabit/noted/actions/runs/49789137767), reached [Healthy in Silicon](https://offbyhabit.net/deployments/c700ff38-7be5-4599-a17b-725267e902c5), and passed the authenticated production smoke. It accepts the additive graph schema and defers graph edits while allowing other queued records to sync.
- A fresh PostgreSQL production dump restored into a separate instance. The isolated upgrade to version 2 preserved the core account, note, revision, sharing, and synchronization fingerprints. The exact rollback build used the upgraded database, deferred an attempted graph write, and persisted a test note. Restarting the M3 application read both the original graph and the rollback note.
- Graph import preserves links present in the destination workspace. References to missing notes and tags are omitted and reported. Conflicting edits are resolved at the graph revision level, including keeping a separate copy.
- Traversal builds a bounded in-memory adjacency index from the authorized PostgreSQL graph snapshot. Individual graphs support up to 300 nodes, 900 relationships, and a 512 KiB serialized snapshot. The server caps each traversal at eight hops, 300 nodes, and 3,000 scanned arcs.

- The release [`803a2f235d881f075821b0926f94fe1f3c92a1f6`](https://github.com/offbyhabit/noted/commit/803a2f235d881f075821b0926f94fe1f3c92a1f6) passed [GitHub Actions](https://github.com/offbyhabit/noted/actions/runs/49792886826). Go tests, PostgreSQL integration, race detection, vet, govulncheck, TypeScript, six frontend unit tests, npm audit, and all 12 Playwright scenarios passed. CI passed the Docker build, container persistence and restore checks, secret scan, and high and critical image vulnerability scans.
- Inspected the rendered graph at 1440 × 900 in dark mode and 390 × 844 in light mode. The browser regression verifies that two connected nodes fit in both viewports and exercises Markdown, JSON import and export, traversal, and an offline edit conflict between devices.
- The verified push triggered [Silicon deployment](https://offbyhabit.net/deployments/121c7bdd-0664-4798-bda0-917f35482779). The running container reported the exact SHA and Healthy. Production PostgreSQL reported clean schema version 2. Authenticated smoke checks confirmed notes, search, linked graph nodes, Markdown, traversal, diagnostics, fixture deletion, and session revocation.

## M4 · Local inference providers

**Deployed and verified.** Authorized administrators can save account-specific Ollama, LM Studio, and OpenAI-compatible providers, test approved endpoints, and identify available models. The Go adapters support ordinary chat, cancellable text streams, and batched embeddings. M4 provider settings are independent from the note and graph feed.

- Operator-configured origins and address pins constrain outbound requests. Tests reject unsafe origins, blocked metadata addresses, DNS rebinding, and redirects. AES-256-GCM credentials are bound to the account, provider ID, and origin. PostgreSQL tests verify ciphertext, isolation, credential replacement rules, and request concurrency.
- Protocol tests cover native Ollama NDJSON, compatible SSE, LM Studio model discovery, response bounds, malformed responses, cancellation, timeouts, and ordered embedding vectors. Browser tests configure, test, and remove a provider using a controlled local protocol fixture. Desktop graphite and mobile light views were inspected.
- The schema-compatible rollback release [`60729ca28fdc94c08c7838ee27986f56a973f8af`](https://github.com/offbyhabit/noted/commit/60729ca28fdc94c08c7838ee27986f56a973f8af) passed [GitHub Actions](https://github.com/offbyhabit/noted/actions/runs/49794622468), reached [Healthy in Silicon](https://offbyhabit.net/deployments/76882345-9654-4968-a47a-7901a21d850c), and passed the authenticated notes and graph smoke.
- A fresh PostgreSQL production dump restored into a separate instance. The version 3 upgrade preserved the existing account, note, graph, sharing, and synchronization fingerprints. The exact rollback application wrote a note and graph against the upgraded schema. Restarting the M4 application verified both writes and the retained provider configuration and ciphertext.
- No Ollama or LM Studio executable or listener was found at the checked locations, and no local inference provider was configured in production. Real-model inference remains unverified. The production workspace uses the default disabled setting.

- The release [`f5619de38417978f00382ddb4626a4d0390319ff`](https://github.com/offbyhabit/noted/commit/f5619de38417978f00382ddb4626a4d0390319ff) passed [GitHub Actions](https://github.com/offbyhabit/noted/actions/runs/49797409214), including Go race detection and vulnerability checks, frontend validation, 12 Playwright scenarios, container persistence and restore, secret scanning, and the high and critical image vulnerability scans.
- The verified commit triggered [Silicon deployment](https://offbyhabit.net/deployments/fb4fcbe7-44aa-4fec-b686-d3750f59d25b). The running container reported the exact SHA and Healthy. PostgreSQL reported clean version 3 with no configured providers. Authenticated smoke checks passed for notes, sync, native search, graphs, Markdown, and the disabled provider-management boundaries. The verification did not send any production data to an inference endpoint.

## M5 · Durable knowledge indexing

**Deployed and verified.** PostgreSQL schema 4 stores embedding profiles, recoverable jobs, Markdown chunks, and versioned float32 vectors. Note and graph writes queue or invalidate jobs in their source transaction. Workers claim jobs with expiring leases, release database locks before inference, and revalidate the source before publishing. Note and node content stays on the configured local inference destination.

- Go tests against PostgreSQL, race detection, vet, and govulncheck passed. TypeScript, six frontend unit tests, npm audit, the production frontend build, and all 12 Playwright scenarios passed. Inspected the rendered index controls at 1440 × 900. The browser fixture exercises model discovery, indexing a real saved note through the application, pause, and rebuild.
- PostgreSQL integration tests cover revision invalidation, linked note metadata, model incompatibilities, transient inference failures, expired leases, restart reconstruction, deletion, and account isolation. The exact index keeps four resident account slots under a configurable memory budget. Larger account indexes report the limit in settings. A model changed behind an unchanged provider identifier requires a manual rebuild.
- A production PostgreSQL backup restored into an isolated instance at version 3. The upgrade to version 4 preserved core account, note, revision, graph, sharing, and synchronization fingerprints. The compatible application wrote a note and a graph on version 4. Resuming M5 recovered the queued jobs and verified the writes and retained provider configuration.
- The compatibility release [`944e494b540695b23506f4e16cda0dc954975b30`](https://github.com/offbyhabit/noted/commit/944e494b540695b23506f4e16cda0dc954975b30) passed [GitHub Actions](https://github.com/offbyhabit/noted/actions/runs/49859478320), reached [Healthy in Silicon](https://offbyhabit.net/deployments/77bed654-de72-425b-bd01-2d6d5a88b38e), and passed authenticated production smoke checks.
- Embedding tests use controlled local endpoint fixtures. Production indexing requires an approved inference destination and an explicitly selected embedding model.
- The release [`828bff92ac7dbdf1dc62ff341488b7b80e6929f1`](https://github.com/offbyhabit/noted/commit/828bff92ac7dbdf1dc62ff341488b7b80e6929f1) passed [GitHub Actions](https://github.com/offbyhabit/noted/actions/runs/49862994226), including PostgreSQL and browser tests, Compose validation, container restart and restore, secret scanning, and high and critical image scans.
- The verified commit triggered [Silicon deployment](https://offbyhabit.net/deployments/f949c00a-0421-45ed-9930-59a9555ccf6b). The exact running container reported Healthy and PostgreSQL reported clean version 4. Authenticated readiness, note sync, search, graph persistence, group isolation, and indexing administrator boundaries passed. Production has zero embedding profiles or jobs. Real-model embedding remains unverified.

## M6 · Hybrid retrieval and GraphRAG

**Deployed and verified.** Workspace sessions can retrieve exact matches, BM25 results, and scoped semantic chunks through weighted Reciprocal Rank Fusion. Bounded typed graph traversal adds related nodes and linked notes. Context carries source and graph revisions, byte spans, scores, and relationship paths. It has a serialized byte budget and remains separate from future chat instructions. The endpoint returns lexical results when a model is unconfigured or unavailable. No schema change is required, and the M5 image remains compatible with version 4.

- Go tests with PostgreSQL, race detection, vet, govulncheck, TypeScript, six frontend unit tests, npm audit, production build, and all 12 Chromium scenarios passed locally. Browser checks call retrieval from a signed-in graph workspace and confirm request-origin protection, scoped exact matching, and relationship provenance.
- Integration coverage includes cross-account graph and note IDs, nested folders and tags, cyclic and disconnected graph links, contradictory relationships, stale index exclusion, deleted sources, budget enforcement, untrusted context serialization, provider failures, and lexical fallback.
- A reproducible evaluation used four technical queries and 13 indexed notes and nodes across four graphs. It ran on an Intel Core i5-9400F with an isolated PostgreSQL database reached over an SSH tunnel and a deterministic loopback embedding fixture. `TestRetrievalEvaluation` reports the following measurements. Coverage counts relevant sources with actual attributable Markdown in the result. The semantic fixture tests ranking mechanics and leaves real-model relevance unmeasured.

| Mode | Precision at 4 | Recall at 4 | MRR | Coverage | Mean latency | Mean context |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Lexical | 0.625 | 0.833 | 1.000 | 0.833 | 16.70 ms | 1,119 B |
| Semantic | 0.750 | 1.000 | 1.000 | 1.000 | 19.41 ms | 1,290 B |
| Hybrid with traversal | 0.750 | 1.000 | 1.000 | 1.000 | 21.84 ms | 2,308 B |

- A separate run used actual all-MiniLM embeddings served by a loopback OpenAI-compatible `llama-server` against the same disposable dataset. Precision at 4 was 0.625 for semantic-only and 0.688 for hybrid. Recall and relevant-source coverage were 0.833 and 0.917, with MRR 1.000 for both. Mean latency was 28.00 ms and 28.88 ms, and mean serialized context was 1,193 B and 2,206 B. The same compatible Go adapter also discovered and streamed text from a local Qwen2.5 0.5B model. These small trials used synthetic workspace content. Production inference remains disabled. [llama.cpp release](https://github.com/ggml-org/llama.cpp/releases/tag/b13382), [all-MiniLM](https://ollama.com/library/all-minilm), [Qwen2.5](https://ollama.com/library/qwen2.5:0.5b).
- Release [`5df0adf9ca0ae608349f571879fddc92fd0ac34e`](https://github.com/offbyhabit/noted/commit/5df0adf9ca0ae608349f571879fddc92fd0ac34e) passed [GitHub Actions](https://github.com/offbyhabit/noted/actions/runs/49867443520), including the PostgreSQL, browser, container build and persistence, and security gates. The push triggered [Silicon deployment](https://offbyhabit.net/deployments/b22fa3c2-e19a-4a49-93bc-d2f00b3606b6). The exact running container reported Healthy and clean PostgreSQL version 4. Authenticated smoke checks confirmed lexical GraphRAG with typed provenance and linked Markdown, isolation after deletion, note synchronization, graph rendering, and unavailable provider administration for the ordinary test account.

## M7 · Local AI workspace and Context Playground

**Deployed and verified.** Schema 5 adds PostgreSQL conversation and message history. The workspace supports model and source selection, streamed Markdown, stopping with partial text retained, regeneration with previous replies preserved, deletion, source navigation, and saving replies as notes. The Playground supports retrieval without a chat model, configurable ranking, actual prompts and graph paths, local model comparison, and Markdown and JSON export.

- The compatible build [`3e91f481e4b3f7a78e9e712f866cc9494a9d95f2`](https://github.com/offbyhabit/noted/commit/3e91f481e4b3f7a78e9e712f866cc9494a9d95f2) passed [GitHub Actions](https://github.com/offbyhabit/noted/actions/runs/49869267797), reached [Healthy in Silicon](https://offbyhabit.net/deployments/86411e1c-5403-446d-a42e-910006452ebc), and passed the authenticated notes, graph, and retrieval smoke.
- A production PostgreSQL dump restored to an isolated database at clean version 4. The version 5 upgrade preserved the core account, note, graph, share, and synchronization fingerprints. The test streamed and stored a response from an actual local Qwen2.5 0.5B model using a synthetic question with workspace knowledge turned off. The exact compatibility build wrote a note and graph on version 5. M7 resumed and read both records and the retained conversation response. Production inference remains disabled.
- The PostgreSQL service regression verifies model selection, exact prompt serialization, cancellation reaching the provider, durable partial text, conversation isolation, rejection of duplicate requests, history after reopening PostgreSQL, and deletion. Playwright verifies a selected note, highlighted code and tables in a streamed reply, actual context and model metrics, regeneration, stop, saving a note, deletion, retrieval-only preview, export, and comparison. Inspected actual desktop dark and mobile light screens.
- Go tests against PostgreSQL, race detection, vet, govulncheck, TypeScript, six frontend unit tests, npm audit, the frontend production build, and all 12 Chromium scenarios passed locally.
- The first [release candidate scan](https://github.com/offbyhabit/noted/actions/runs/49920485509/job/153857469138) blocked promotion on CVE-2026-137717 in the PostgreSQL image's inherited Kerberos libraries. The corrective build pins the fixed Alpine package on AMD64 and ARM64. [Alpine package](https://pkgs.alpinelinux.org/package/v3.25/main/x86_64/krb5-libs).
- Exact release [`37974f5f544fd0797c1e0743bdd8297e46d20f0c`](https://github.com/offbyhabit/noted/commit/37974f5f544fd0797c1e0743bdd8297e46d20f0c) passed [all GitHub gates](https://github.com/offbyhabit/noted/actions/runs/49921260213). A fresh production PostgreSQL backup restored successfully before the patched image replaced the existing container on the same persistent volume and private network. The running database reports the patched `krb5-libs` package.
- The verified push triggered [Silicon deployment](https://offbyhabit.net/deployments/59588040-7277-4193-8d0b-afbe0ad58d93). The exact running container reported Healthy, and PostgreSQL reported clean version 5. Authenticated synthetic smoke confirmed conversation persistence and cleanup, the browser Playground with attributed Markdown, restrictions on inference, note sync, search, and graphs.

## M7.1 · Email-code password recovery

**Deployed and verified with recovery awaiting SMTP configuration.** Users can request an eight-digit code from the sign-in page once an SMTP relay is configured, enter it with a new password, and sign in again. SMTP submission requires verified TLS. The request acknowledges enrolled and unenrolled addresses identically. PostgreSQL schema 6 stores only keyed code digests and delivery and attempt limits. A successful reset atomically consumes the code, updates the Argon2id password hash, and revokes previous sessions.

- PostgreSQL tests verified expiration, reuse and concurrent submissions, account isolation, the per-account delivery and verification limits, session revocation, stale credentials, and relay failure. SMTP tests exercised implicit TLS and STARTTLS, rejected an untrusted certificate, and refused plaintext submission.
- All 13 Chromium scenarios passed, including browser recovery through a loopback TLS SMTP relay and fresh login with the new password. Inspected the form in 1440 × 900 and 390 × 844 captures. Go tests, race detection, vet, govulncheck, TypeScript, six frontend unit tests, npm audit, and production frontend build passed.
- The compatibility release [`f1590410fc59c20914fb259c3a8a3b00b70092b4`](https://github.com/offbyhabit/noted/commit/f1590410fc59c20914fb259c3a8a3b00b70092b4) passed [GitHub Actions](https://github.com/offbyhabit/noted/actions/runs/49922995608) and reached [Healthy in Silicon](https://offbyhabit.net/deployments/537a3f53-4d90-479a-9b1b-0d02325750d7).
- A production dump restored into an isolated PostgreSQL instance at version 5. The upgrade preserved existing fingerprints. A synthetic account changed its password and lost its previous session. The exact rollback application accepted the new password and wrote a note and graph on version 6. M7.1 resumed and verified the new password and both writes.
- Production delivery uses the relay configured in Silicon. The TLS SMTP protocol and end-to-end workflow were verified against test fixtures. Production mail depends on operator relay configuration.
- Exact release [`fc20722266f2abc10994ea253fdadf1fa8b696ac`](https://github.com/offbyhabit/noted/commit/fc20722266f2abc10994ea253fdadf1fa8b696ac) passed [GitHub Actions](https://github.com/offbyhabit/noted/actions/runs/49925155962), including all 13 browser scenarios, Compose and container restore, dependency and secret scans, and image security checks. The push triggered [Silicon deployment](https://offbyhabit.net/deployments/6089de5b-6b7d-4854-bffb-7ee0b705d7d5). The running container matched the exact SHA and reported Healthy. PostgreSQL reported clean version 6. Production smoke verified the disabled-state reset page and API, ordinary authenticated sign-in, notes, synchronization, graphs, and the Context Playground.

## M8 · Scoped Knowledge API

**Deployed and verified.** Schema 7 stores hashed bearer tokens with explicit grants, scopes, expirations, revocation, and last-used times. Settings creates and revokes tokens and displays a new secret once. The versioned API supports graph reads, lexical search, attributed hybrid retrieval, prompt construction, and cancellable local inference. Token grants restrict both candidate selection and final source resolution.

- PostgreSQL and authenticated HTTP tests passed for foreign-account and same-account source isolation, nested folders and graph links, token expiry and revocation, hashed storage, read and inference permissions, request limits, usage, stateless JSON chat, SSE, and interruption of a revoked stream. The browser tests create a restricted token, call the API, check recent usage, and revoke it. Inspected desktop dark and mobile light captures. Go tests, race detection, vet, govulncheck, TypeScript, six frontend unit tests, npm audit, production build, and all 13 Chromium scenarios passed.
- The compatibility build [`61804e7493a7b02c5c6c7962b96707bc3b6ffd5c`](https://github.com/offbyhabit/noted/commit/61804e7493a7b02c5c6c7962b96707bc3b6ffd5c) passed [GitHub Actions](https://github.com/offbyhabit/noted/actions/runs/50002886682) and reached [Healthy in Silicon](https://offbyhabit.net/deployments/4a7ca505-5541-40f7-b588-33e8b102772b).
- A production dump restored to clean schema 6 in isolation. The upgrade preserved core account and workspace fingerprints. An issued token and its permitted note survived an application rollback on schema 7. The compatible build wrote a note and graph. M8 resumed, verified both writes and used the original token to retrieve only its authorized note.
- Release [`d4d736055872aaafda604b98b9a0534648ca1594`](https://github.com/offbyhabit/noted/commit/d4d736055872aaafda604b98b9a0534648ca1594) passed [GitHub Actions](https://github.com/offbyhabit/noted/actions/runs/50005354028) and reached [Healthy in Silicon](https://offbyhabit.net/deployments/17f42789-3bc6-4252-9bab-e1abc4105a21). The running container matched the tested SHA and reported clean schema 7. Authenticated production smoke passed for note sync, search, graph traversal, Context Playground, scoped token issuance and retrieval, denial outside the grant, and revocation. Password recovery screens and the disabled-until-configured state were also verified.
- The external API contract and cURL, Go, and JavaScript examples are in [Knowledge API](KNOWLEDGE_API.md). Production model calls require an approved local provider.

## M9 · Final security, performance, and recovery validation

**Deployed and verified.** This release keeps clean PostgreSQL schema 7 and the existing Silicon configuration. It unifies streamed and known-length JSON limit handling and avoids rebuilding the vector index after each durable job. Readers still compare revisions, scopes, and database generations. [Security review](SECURITY.md).

- Release [`8addb5d56d71ad0bbae8d0617dd42a7b6c2e87a5`](https://github.com/offbyhabit/noted/commit/8addb5d56d71ad0bbae8d0617dd42a7b6c2e87a5) passed [all three GitHub jobs](https://github.com/offbyhabit/noted/actions/runs/50008717598), including repository secret history, Compose, image builds and scans, container restart and PostgreSQL restoration, and the application and browser suites. The authenticated GitHub connection verified the exact candidate while the public endpoint was rate-limited. Promotion to `main` triggered [the Healthy Silicon deployment](https://offbyhabit.net/deployments/e43d2dc8-44fa-4ab2-8068-c5b6d5953b39). The running label matched the tested SHA, the runtime UID was 10001, and PostgreSQL reported clean schema 7. Production smoke passed for sign-in, note sync and isolation, search, Markdown tables and Go highlighting, public link revocation and viewer analytics, Knowledge API grants and revocation, GraphRAG, and the retrieval-only Playground. Readiness, the request limit, security headers, and absent public profiling routes were checked.
- Go tests against PostgreSQL, race, vet, and govulncheck passed. Frontend type checks, six unit tests, npm audit, the production asset build, and all 14 Chromium scenarios passed. The release browser fixture covers five viewport sizes and uses long technical content, nested notebooks, and light and dark workspace surfaces. Existing browser workflows cover notes, mind maps, graphs, search, model setup, Context Playground and Inspector, tokens, sharing, synchronization, recovery, and Trash.
- The 300-job benchmark improved from 19.51 to 39.32 jobs/s. CPU and heap profiles identified per-job account snapshots. See [Performance](PERFORMANCE.md) for HTTP, database, search, graph, worker, and editor measurements and repeatable commands.
- Real local all-MiniLM embedding and Qwen2.5 streaming checks passed. Hybrid retrieval reached recall@4 of 0.917 against 0.833 for either individual mode on the four-query fixture. Native Ollama and LM Studio adapters passed controlled protocol tests. Actual inference with those two providers and production inference are unverified.
- Enabled a daily 30-day-retention encrypted PostgreSQL backup on the homelab host. A manually transferred encrypted off-host copy matched the server checksum, decrypted using a recovery key in a fresh keyring, and restored to clean schema 7 in a separate PostgreSQL database. An isolated run signed in, rebuilt search, and verified a share and its visit analytics after restart. A separate restore tested an encrypted synthetic provider credential with the original external key and rejection with a different key. The homelab has no dedicated off-host filesystem mounted for automatic transfer. See [Deployment](DEPLOYMENT.md#scheduled-encrypted-backups).
- SMTP recovery remains optional. The TLS test relay passed recovery end to end. Production currently awaits the operator's relay configuration.

## Native companion

| Milestone | Evidence |
| --- | --- |
| Mobile M0 · Repository and API audit | Completed. Reviewed authentication, origin checks, revisions, idempotent sync, sharing, and AI against the Go handlers and OpenAPI. The live server passed readiness and capability checks. [Native API compatibility](mobile/BACKEND.md). |
| Mobile M1 · Application shell and authentication | TypeScript, dependency compatibility, and four transport tests passed. Android 36 emulator connected to the production HTTPS origin with a dedicated release test account, signed in, listed active sessions, restored a session after restart, and signed out. iOS device verification is pending. |
