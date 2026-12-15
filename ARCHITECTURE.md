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
| Storage and search | `internal/postgresdb` opens the pgx pool, initializes GORM, and applies versioned SQL migrations. The domain repositories use GORM for routine persistence and SQL for compound writes. PostgreSQL provides temporary indexed text search until M2. |
| Deployment | A multistage Dockerfile embeds the built client in a non-root Go runtime on port 8080. Silicon builds exact revisions from the repository's `main` branch. The PostgreSQL service uses a private network and a persistent volume. The existing reverse proxy terminates public HTTPS. |

Account-level row locks and transactional change counters preserve synchronization commit order. The legacy importer copies the SQLite identifiers, hashes, timestamps, cursors, and links into PostgreSQL. Native indexes, embeddings, retrieval, and inference are later milestones with separate gates.
