# Changelog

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
