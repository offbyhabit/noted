# Architecture

This describes the application, its persistence layer, and its synchronization boundaries. See [MILESTONES.md](MILESTONES.md) for verified changes and [ROADMAP.md](ROADMAP.md) for planned changes.

| Area | Current design |
| --- | --- |
| Process and routing | `cmd/noted` opens storage, builds the Chi HTTP router, serves the embedded Vite app and `/api/v1` from one origin, and drains requests at shutdown. `/healthz` checks the process and `/readyz` checks the database. |
| Identity | `internal/auth`, `users`, `sessions`, and `middleware` handle Argon2id passwords, hashed opaque sessions, secure cookies, same-origin writes, and scoped queries. |
| Workspace | The Go domain packages for notes, folders, tags, settings, and mind maps validate records and associations. React, CodeMirror, React Flow, and persisted appearance preferences provide the workspace. |
| Markdown | Plain Markdown is the stored and synced format. `MarkdownView.tsx` serves note previews, public shares, and Live block widgets. React Markdown parses CommonMark with GFM, applies a sanitizer, and renders KaTeX and restricted Mermaid output. Shiki loads local grammars on demand and React renders token text. CodeMirror's GFM syntax tree drives Live, Source, Split, and structured table editing. |
| Sharing | `internal/shares` handles owner-scoped public link configuration and visit aggregates. PostgreSQL stores share metadata and recent visit IDs. The application process counts concurrent SSE connections in memory. |
| Synchronization | Account-scoped IndexedDB holds local records and queued UUID mutations. `internal/sync` applies revisions, records mutation outcomes and tombstones, and serves ordered cursor pulls. SSE tells clients when to pull. Conflicts preserve both inputs for explicit resolution. |
| Storage and search | `internal/postgresdb` opens the pgx pool, initializes GORM, and applies versioned SQL migrations. The domain repositories use GORM for routine persistence and SQL for compound writes. The private Go search engine builds inverted indexes from current records and consumes committed, per-account change log entries. A read-only PostgreSQL snapshot aligns index refresh and final source validation. |
| Deployment | A multistage Dockerfile embeds the built client in a non-root Go runtime on port 8080. Silicon builds exact revisions from the repository's `main` branch. The PostgreSQL service uses a private network and a persistent volume. The existing reverse proxy terminates public HTTPS. |

Account-level row locks and transactional change counters preserve synchronization commit order. The legacy importer copies the SQLite identifiers, hashes, timestamps, cursors, and links into PostgreSQL. Each resident search index is a derived, memory-budgeted account partition. It reconstructs from PostgreSQL on start or first use, applies note and tag changes across devices, and validates the owner, active state, and revision again before returning a result. Weighted BM25 combines term and document frequencies with title and tag weights. The sorted vocabulary supports prefix lookup through binary search. Exact identifiers use hash maps. Bounded query caches contain ranked IDs and revisions, keyed by account, filters, pagination, and index generation.

The native vector interface stores contiguous normalized float32 vectors for an isolated model partition. Exact cosine retrieval costs O(n × d) plus worst-case O(n log k) top-k maintenance. Note search uses lexical retrieval. Knowledge retrieval adds graph traversal and provider-generated vectors when available. The PostgreSQL text index remains available for compatible rollback.


## Knowledge graphs

A graph is an account-owned, revisioned synchronization record. The same transaction updates the graph, semantic node and relationship rows, note and tag associations, configuration, and canvas layout before publishing its change. Relationships carry their own IDs, direction, label, and revision. Note or tag deletion removes active associations and leaves an unavailable reference in the graph until the owner edits it. Graph deletion cascades through graph-owned rows and preserves referenced notes.

The workspace reuses React Flow and the sanitized Markdown renderer. A graph edit stores a bounded JSON snapshot in the account's existing offline queue. Concurrent edits use the graph revision and can be reconciled with a conflict copy. Markdown and graph import files are validated against the destination account before linking sources.

The traversal endpoint reads one authorized graph snapshot from PostgreSQL and builds immutable outgoing and incoming adjacency lists in Go. Building costs O(V + E) for that graph. A keyed adjacency lookup averages O(1). Traversal is bounded by visited nodes, scanned arcs, and depth, and records the parent relationship for each result. Cycle detection operates on the explored arcs. Graph content and indexes stay within their account boundaries.


## Local inference

The optional Go local AI service scopes provider settings to an administrator's account. It uses a PostgreSQL row for validated settings and AES-GCM ciphertext. Provider requests use an operator-approved origin, a pinned dial, and request limits. The adapters translate native Ollama NDJSON or compatible SSE into a shared text stream. The client can cancel the originating HTTP request. The configured inference server performs generation and embeddings; the noted container holds no model runtime or weights.


## Knowledge indexing

Versioned PostgreSQL tables store an account's selected embedding model, recoverable indexing jobs, Markdown chunks, and vector bytes. Source triggers queue jobs in the same transaction as note and graph changes. Deletion removes associated derived data, and a new job epoch immediately excludes obsolete vectors from the active index. Linked note edits refresh the referencing node's metadata. Chunk positions describe UTF-8 byte spans in note Markdown or in the graph node's description and Markdown joined by a blank line. Empty bodies use their title as the source text.

Two Go workers claim jobs through `FOR UPDATE SKIP LOCKED`. A lease is recoverable after four minutes. Workers fetch content, request embeddings, and recheck the active generation, source revision, and lease before persisting results. Each generation isolates one account, provider, embedding model, and dimension count. Existing vector bytes are reused for identical chunk input hashes within that generation. Persisted vectors use format version 1 with little-endian float32 values and a version and dimension header.

The resident native vector index loads active chunks from PostgreSQL. Its estimated memory budget is shared across four resident account slots. Source events and successful jobs advance an index version. Workers persist new vectors without rebuilding after every job. Readers rebuild on a version change and validate the version again before returning chunk IDs. The browser receives status and counts. The provider must be configured and indexing explicitly started before any document content is submitted for embeddings.

## Knowledge retrieval

`internal/retrieval` combines exact IDs and normalized titles, weighted BM25, and cosine similarity through weighted Reciprocal Rank Fusion. Note lookup reuses the resident lexical index. A bounded graph snapshot builds its lexical and adjacency indexes in Go. A query's selected note IDs and recursive notebook scope intersect. Explicit graphs contribute their nodes, and graph-only scopes also admit their linked active notes. Unscoped retrieval considers up to eight recently edited graphs and reports when this limit applies. Tag filters restrict both note and graph-node results.

Semantic ranking scopes active chunks before top-k selection. Model outages, stale generations, or missing embeddings leave hybrid requests with lexical results and an explicit status. Directed breadth-first expansion starts from up to six ranked nodes or note links. Shared limits bound the overall number of visited nodes and scanned edges. Graph expansion preserves typed paths, including contradictory relationships. PostgreSQL checks active state, ownership, scope, and source revisions again before emitting any context.

The workspace-session endpoint `POST /api/v1/retrieval` returns Markdown excerpts and attributed references independently of chat inference. The context builder serializes excerpts as a separate `untrustedSources` JSON value, fits them to an encoded byte budget, and reports the byte count as a conservative token estimate. It provides a budget helper for callers reserving room for instructions, history, user input, and output. No retrieval request modifies knowledge or grants execution capability.

## Local AI workspace

`internal/aiworkspace` stores account-scoped conversations and messages in PostgreSQL. Each conversation serializes turn creation through a row lock, and a unique running-state index limits it to one active generation. User turns and assistant placeholders commit before inference. Regeneration adds an alternative response to the last user turn, preserving the previous response. A periodic checkpoint preserves partial text during a stream, and a bounded completion update records stopped and failed states. An expired generation lease allows recovery after process interruption.

Conversation generation and Playground comparison use the same prompt builder. It reserves the selected model's output budget, keeps recent complete turns within the context window, and places JSON-encoded source data in a user message separate from the system message. The Playground can preview the exact message sequence without chat inference. Historical response records retain the source references, paths, and retrieval diagnostics with the source excerpts omitted. The browser uses SSE over a cancellable same-origin request and renders replies with the shared Markdown renderer.

## External Knowledge API

Bearer routes are independent of session cookies. `internal/apitokens` authenticates hashed credentials and returns their account, expiration, and immutable source grants. `internal/retrieval` intersects those grants with the request scope both before ranking and in the final authoritative read. Grants combine explicit graph IDs, current graph-linked notes, active notes under granted notebook trees, and individually selected notes. The token's authorization has no wildcard default. Model chat reuses the workspace prompt builder with the same scoped retrieval boundary and an approved account provider.
