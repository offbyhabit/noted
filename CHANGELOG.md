# Changelog

## M9 · Release validation

- Unified size-limit enforcement and responses for JSON requests with or without a Content-Length header.
- Deferred vector snapshot rebuilds to readers to improve the throughput of durable indexing jobs.
- Added reproducible service benchmarks, browser review fixtures, and scheduled encrypted PostgreSQL backup tooling.

## M8 · Scoped Knowledge API

- Added external graph, lexical search, hybrid retrieval, context, and local chat endpoints.
- Added Settings for issuing and revoking explicitly scoped bearer tokens, with expiration and recent usage.

## M7.1 · Email-code password recovery

- Added an optional SMTP-backed recovery flow with expiring codes, replay prevention, and prior session revocation.

## M7 · Local AI workspace and Context Playground

- Added cancellable streaming conversations with persistent history, alternate responses, source attribution, and saving a reply as a Markdown note.
- Added retrieval controls, prompt and JSON previews, directed graph paths, exports, and local model comparison in the Context Playground.

## M6 · Hybrid knowledge retrieval

- Added session-scoped retrieval combining exact matches, BM25, local vectors, typed graph expansion, and attributed Markdown context.
- Added explicit lexical fallback, source revision validation, and context budgets with measured retrieval diagnostics.

## M5 · Durable knowledge indexing

- Added PostgreSQL-backed embedding jobs with transactional source updates, leases, retries, and restart recovery.
- Added Markdown-aware chunks and model-scoped float32 embeddings with native vector lookup.
- Added indexing progress, memory estimates, and controls to configure, pause, and rebuild an index.

## M4 · Local inference providers

- Added opt-in Ollama, LM Studio, and OpenAI-compatible provider settings for authorized administrators.
- Added model discovery, connection testing, bounded synchronous and streaming chat, and batched embeddings.
- Added destination pinning and encrypted provider credentials, with the ordinary workspace independent of inference availability.

## M3 · Semantic knowledge graphs

- Added a private graph workspace with typed nodes, directed relationships, linked notes, Markdown content, layouts, and an inspector.
- Added graph duplication, mind map conversion, JSON import and export, and bounded directional traversal.
- Added a collapsible Features group with Mind maps, Knowledge graphs, Shared notes, and Search diagnostics.
- Added an additive PostgreSQL migration with a schema-compatible rollback release.

## M2 · Native search

- Added Unicode-aware BM25 note search with exact IDs, prefix matching, and folder, tag, and favorite filters.
- Added authenticated search diagnostics, an exact float32 cosine index, and reproducible benchmarks.
- Reused the committed PostgreSQL synchronization log to refresh indexes after edits, tag changes, and deletions.

## M1 · PostgreSQL

- Added pgx-backed GORM persistence, versioned PostgreSQL migrations, and per-account synchronization counters.
- Added a read-only SQLite import tool with a transactional dry run, row and content verification, and sequence preservation.
- Added the private PostgreSQL service and extended release checks to cover persistence after container recreation and a PostgreSQL restore.

## M0.1 · Markdown editing and rendering

- Live renders inactive GFM tables and code blocks, shows interactive tasks, and reveals the source as you edit.
- Source, Split, and Read retain the same Markdown. Source and Split share the Live editing history, including when returning from Read.
- Added a table grid with alignment, row and column editing, and spreadsheet paste. The formatting toolbar supports language selection, heading levels, inline code, math, and Mermaid.
- Added local language-specific highlighting, code copying and line numbers, heading links, and shared Markdown rendering for public notes.

## M0 · Release verification

- Added Go, frontend, browser, container persistence, and security gates for release candidates.
- Pinned multi-architecture base image digests so CI and Silicon use the same base images.
- Removed runtime OS packages and moved the Docker health probe into the noted binary after the image scanner flagged vulnerabilities in the Alpine runtime.
- Added operator-only account provisioning and an authenticated release smoke check using a dedicated account.
- Documented exact-commit promotion, production verification, and compatible rollback.
