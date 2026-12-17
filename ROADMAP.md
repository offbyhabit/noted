# Roadmap

[IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) defines the full acceptance criteria. [MILESTONES.md](MILESTONES.md) records test and release evidence.

| Milestone | Deliverable |
| --- | --- |
| M0 | Verified baseline, CI quality gates, exact-commit Silicon deployment, and release smoke tests |
| M0.1 | Shared Markdown rendering, genuine Live editing, editable tables, highlighted code, and Markdown browser regressions |
| M1 | PostgreSQL with GORM and SQL migrations, validated SQLite importer, cursor-safe synchronization, and a rehearsed cutover |
| M2 | Native Go hash and lexical indexes, BM25, exact vectors, diagnostic UI, and benchmarks |
| M3 | Semantic graph persistence, workspace editor, native bounded traversal, and sync |
| M4 | Optional local Ollama, LM Studio, and OpenAI-compatible providers |
| M5 | Markdown-aware chunks, durable PostgreSQL jobs, and versioned embeddings |
| M6 | Hybrid ranking, graph expansion, attributed context, and retrieval evaluation |
| M7 | Streaming local AI, conversation persistence, Context Inspector, and Context Playground |
| M7.1 | Email-code password recovery with SMTP delivery, expiration, and session revocation |
| M8 | Scoped external knowledge API, token management, and integration examples |
| M9 | Security and performance validation, browser review, verified disaster recovery, and final release |

M0 through M9 and the email-code recovery checkpoint have been deployed and verified. See [milestone evidence](MILESTONES.md) for the release SHAs, test results, and optional integrations awaiting operator configuration.
