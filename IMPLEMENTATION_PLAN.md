# noted. — Master Implementation Plan

Act as the principal software engineer responsible for evolving the existing noted. application into a reliable, secure, self-hosted personal knowledge infrastructure platform.

This is a complete implementation task, not a planning or scaffolding exercise.

Implement the following architectural and functional improvements:

- Markdown Editor and Rendering Overhaul
- PostgreSQL Migration and GORM Persistence
- Native Go Search and Retrieval Engine
- Semantic Knowledge Graphs
- Local LLM Provider Integration
- Durable Knowledge Indexing and Embeddings
- Graph-aware Retrieval-Augmented Generation
- Local AI Workspace
- Context Playground
- External Knowledge API
- Automated Deployment
- Security and Performance Hardening

Work autonomously through the milestones defined below.

Preserve existing functionality, user accounts, production data, authentication, synchronization, appearance customization, public sharing, analytics, mind maps, and the established visual identity.

Do not rebuild the application from scratch.

# Technology Stack

## Frontend

- React
- TypeScript
- Vite
- Existing design system
- CodeMirror 6
- React Flow
- GSAP for existing landing page animations
- IndexedDB for offline persistence
- Server-Sent Events for real-time synchronization and AI streaming
- CommonMark and GitHub Flavored Markdown-compatible rendering

## Backend

- Go
- Existing HTTP routing architecture
- GORM
- pgx
- PostgreSQL
- golang-migrate
- Native Go search engine
- Native Go graph traversal
- Native Go vector similarity search
- PostgreSQL-backed background workers
- Structured logging using slog

## Local AI

- Ollama
- LM Studio
- OpenAI-compatible local inference servers
- Locally generated embeddings
- Hybrid retrieval
- Graph-aware RAG

## Infrastructure

- Docker
- Docker Compose
- Existing Silicon Panel / WebUI deployment environment
- Existing reverse proxy and HTTPS infrastructure
- Persistent PostgreSQL volume
- Automated Git-based deployment

Maintain a modular monolith architecture.

Do not introduce mandatory external infrastructure such as:

- Redis
- Qdrant
- Elasticsearch
- OpenSearch
- Meilisearch
- Neo4j
- pgvector
- Kubernetes
- RabbitMQ
- Kafka
- External analytics services
- Cloud AI subscriptions

PostgreSQL must be the authoritative persistent data source.

The native Go search engine must manage indexing, lexical retrieval, semantic retrieval, graph traversal, ranking, caching, and retrieval diagnostics.

All previous SQLite-specific architectural requirements are superseded by this specification.

# Autonomous Execution Protocol

Execute milestones sequentially:

- M0 — Repository Audit and CI/CD
- M0.1 — Markdown Editor and Rendering Overhaul
- M1 — PostgreSQL Migration and GORM
- M2 — Native Go Search Engine
- M3 — Knowledge Graph System
- M4 — Local LLM Providers
- M5 — Embedding Engine and Knowledge Indexing
- M6 — Hybrid Retrieval and GraphRAG
- M7 — Local AI Workspace and Context Playground
- M8 — External Knowledge API
- M9 — Security, Performance and Final Integration

For every milestone, follow this execution cycle:

**Inspect → Plan → Implement → Test → Security Review → Build → Commit → Push → Deploy → Verify → Document**

Do not proceed to the next milestone until the current milestone satisfies its acceptance criteria.

Every milestone must be independently buildable, testable, deployable, and operational.

Do not implement all milestones simultaneously.

Do not stop after generating implementation plans.

Do not request confirmation for ordinary implementation decisions, dependency installation, Git commits, pushes, or deployments within the authorized project scope.

Automatic deployment after every successfully completed milestone is explicitly authorized.

If a critical test, migration, deployment, or security check fails, resolve the issue before continuing.

If completion requires unavailable credentials, inaccessible infrastructure, or another external prerequisite, document the exact blocker and do not falsely report completion.

Never bypass testing or security requirements to maintain implementation momentum.

# Repository Management

Inspect the existing repository before modifying code.

Review:

- Repository structure
- Existing branches
- Git remotes
- CI/CD workflows
- Environment configuration
- Docker configuration
- Deployment scripts
- Existing tests
- Database schema
- Existing architectural documentation

Respect existing uncommitted changes.

Do not overwrite unrelated user work, force-push, rewrite published Git history, or commit secrets.

Maintain:

- `AGENTS.md`
- `IMPLEMENTATION_PLAN.md`
- `ROADMAP.md`
- `ARCHITECTURE.md`
- `MILESTONES.md`
- `DEPLOYMENT.md`
- `SECURITY.md`
- `CHANGELOG.md`

Record for every milestone:

- Implementation status
- Completed functionality
- Architectural decisions
- Database changes
- Tests executed
- Test results
- Security findings
- Performance measurements where applicable
- Known limitations
- Git commit SHA
- Deployment status
- Post-deployment verification results

Use conventional commit messages.

Create milestone-specific branches where appropriate and integrate them into the configured deployment branch using the existing repository workflow.

Push every completed milestone to the remote repository.

Use feature flags to prevent unfinished cross-milestone functionality from appearing in production.

# Milestone M0 — Repository Audit and Automated Deployment

Inspect the current application architecture and establish a verified development and production baseline.

Review:

- Authentication and sessions
- Notes and notebooks
- Markdown editor
- Mind maps
- Public sharing
- Live viewer analytics
- Appearance settings
- Synchronization protocol
- SQLite persistence
- Existing search functionality
- Frontend components
- Docker deployment
- Silicon Panel integration
- Reverse proxy configuration

Execute existing tests and production builds.

Document pre-existing failures separately from newly introduced regressions.

## CI/CD Pipeline

Reuse the existing deployment workflow whenever possible.

If no reliable pipeline exists, establish one using the available Git repository and homelab infrastructure.

Implement:

- Automated Go testing
- Automated frontend testing
- TypeScript validation
- Dependency vulnerability scanning
- Secret scanning
- Production Docker image builds
- Immutable image tags based on Git commit SHA
- Automated deployment
- Database migration execution
- Application readiness checks
- Post-deployment smoke tests
- Deployment failure detection
- Deployment serialization
- Compatible release rollback

Inspect the actual Silicon deployment environment.

Use supported mechanisms such as existing deployment commands, registry-based updates, authorized SSH, or verified webhooks.

Do not invent Silicon-specific API endpoints or assume undocumented infrastructure capabilities.

Keep deployment credentials in secure secret management mechanisms.

Never expose credentials in repository files or logs.

Do not mount the Docker socket into the application container.

Do not disable TLS verification.

## Acceptance Criteria

- Existing architecture is documented.
- Application baseline is verified.
- Existing functionality remains operational.
- CI/CD pipeline is functional.
- Production image builds succeed.
- Automated deployment works.
- Post-deployment smoke tests pass.
- Rollback procedures are documented.

Commit:

`chore(infra): establish automated testing and deployment pipeline`

Push, deploy, and verify before starting M0.1.

# Milestone M0.1 — Markdown Editor and Rendering Overhaul

The current Markdown editor has critical functionality problems.

Tables are not rendered correctly, fenced code blocks are not properly recognized, and programming language syntax highlighting is missing or broken.

Identify the root causes in the existing implementation before introducing dependencies or modifying editor architecture.

Do not apply superficial CSS fixes to broken parsing logic.

## Shared Markdown Rendering Engine

Establish a consistent Markdown rendering pipeline.

Use CommonMark-compatible parsing with GitHub Flavored Markdown extensions.

Evaluate existing dependencies before introducing:

- `react-markdown`
- `remark-gfm`
- `remark-math`
- `rehype-katex`
- Shiki or `rehype-highlight`
- `rehype-sanitize`

Prefer Shiki for high-quality syntax highlighting where compatible with the existing architecture.

Bundle required assets locally.

Markdown must remain the canonical document format.

Do not replace Markdown persistence with HTML or proprietary editor JSON.

Create shared parsing and rendering infrastructure for:

- Note editor previews
- Reading mode
- Split mode
- Public shared notes
- Knowledge graph node content
- Local AI conversations
- Context Playground
- Future Markdown-based features

## Editor Modes

Repair and verify all existing editor modes.

**Live Preview**

Implement a genuine live Markdown editing experience comparable to Obsidian or Typora.

Use CodeMirror syntax trees, decorations, and widgets where appropriate.

Render Markdown visually while preserving the underlying editable Markdown source.

Reveal syntax when editing corresponding content.

Preserve cursor positioning, selection, keyboard navigation, undo, and redo.

**Source Mode**

Provide editable raw Markdown with appropriate syntax highlighting.

**Split Mode**

Provide synchronized source and rendered preview.

Support optional synchronized scrolling.

**Reading Mode**

Provide fully rendered Markdown without visible formatting syntax or unnecessary editing controls.

Switching modes must never modify or corrupt the underlying document.

## Code Blocks

Implement complete fenced code block support.

Support:

- Triple-backtick fences
- Tilde fences
- Language identifiers
- Inline code
- Multiline code
- Language-specific highlighting
- Unspecified languages
- Unknown language fallback
- Copy code button
- Language label
- Optional line numbers
- Horizontal scrolling
- Preserved indentation and whitespace

Support at minimum:

- Go
- JavaScript
- TypeScript
- Python
- Rust
- C
- C++
- Java
- Bash
- SQL
- HTML
- CSS
- JSON
- YAML
- TOML
- XML
- Dockerfile
- Markdown

Use distinct code block surfaces with readable monospace typography.

Integrate syntax highlighting themes with existing appearance settings.

Do not send private code snippets to external services.

## Markdown Tables

Implement complete GitHub Flavored Markdown table support.

Support:

- Header rows
- Multiple columns
- Multiple rows
- Left, center, and right alignment
- Inline formatting
- Inline code
- Links
- Empty cells
- Escaped pipe characters
- Responsive overflow

Render actual semantic HTML tables in reading and preview modes.

Implement functional table editing:

- Insert table from toolbar
- Select row and column counts
- Add and remove rows
- Add and remove columns
- Change column alignment
- Navigate between cells
- Paste tab-separated spreadsheet content
- Automatically format Markdown table syntax

All editing operations must correctly update the canonical Markdown source.

Tables must remain fully editable in Source mode.

## Formatting Toolbar

Audit every existing toolbar action.

Implement or repair:

- Bold
- Italic
- Strikethrough
- Headings
- Inline code
- Code blocks
- Tables
- Links
- Images
- Blockquotes
- Ordered lists
- Unordered lists
- Task lists
- Horizontal rules
- Mathematical expressions
- Mermaid diagrams

Toolbar actions must operate on the actual selection and cursor position.

Provide a language selector when inserting code blocks.

Provide a compact table size selector when inserting tables.

All formatting operations must support undo and redo.

Do not leave non-functional toolbar controls.

## Additional Markdown Functionality

Verify:

- Nested lists
- Task lists
- Interactive checkboxes in editable modes
- Blockquotes
- Footnotes
- Autolinks
- Heading anchors
- Internal wiki links
- Mathematical expressions
- Mermaid diagrams
- Escaped characters
- Unicode content
- Images and alternative text

Public read-only pages must not permit task checkbox mutations.

Preserve existing document contents without silently rewriting them.

## Rendering Security

Treat all Markdown as untrusted input.

Implement:

- Safe Markdown parsing
- Explicit HTML sanitization
- Unsafe URL rejection
- XSS protection
- Secure external link handling
- Restricted Mermaid rendering
- Document complexity limits
- Safe image rendering

Disable arbitrary raw HTML execution by default.

Never use unsanitized `dangerouslySetInnerHTML`.

Configure sanitization carefully so that legitimate syntax highlighting, KaTeX, and supported diagram output remain functional.

Do not weaken sanitization merely to fix rendering problems.

## Editor Performance

Maintain responsive typing for large technical notes.

Use incremental updates, memoized rendering, lazy-loaded language grammars, bounded rendering work, and efficient editor decorations.

Avoid unnecessary full-document parsing and highlighting on every keystroke.

## Browser Testing

Create comprehensive Markdown regression fixtures.

Test:

- Actual rendered tables
- Table insertion and editing
- Fenced code blocks
- Language-specific syntax highlighting
- Clipboard operations
- Toolbar actions
- Editor mode switching
- Undo and redo
- Autosave
- Document persistence
- Synchronization
- Public share rendering
- Light and dark themes
- XSS prevention

Use Playwright to inspect actual browser rendering.

Do not treat successful compilation as proof that the editor works.

## Acceptance Criteria

- Tables render and can be created correctly.
- Code blocks render correctly.
- Language-specific syntax highlighting works.
- Toolbar actions are functional.
- Live, Source, Split, and Read modes work consistently.
- Markdown survives save, reload, synchronization, and mode switching.
- Public shared notes use the corrected renderer.
- Security tests pass.
- Browser regression tests pass.

Commit:

`fix(editor): overhaul markdown rendering and editing functionality`

Push, deploy, and verify before starting M1.

# Milestone M1 — PostgreSQL Migration and GORM Persistence

Migrate the application from SQLite to PostgreSQL.

Use:

- `gorm.io/gorm`
- `gorm.io/driver/postgres`
- `github.com/golang-migrate/migrate/v4`
- pgx-backed PostgreSQL connectivity

## Persistence Architecture

Separate:

- Database connection management
- ORM models
- Domain models
- Repository implementations
- Schema migrations
- Transaction management
- Database health checks

Use GORM for ordinary CRUD operations, associations, and transactions.

Use explicit parameterized SQL for complex queries, bulk operations, analytics, and performance-critical workloads where appropriate.

Do not force all database operations through ORM abstractions.

Avoid unnecessary generic repository frameworks.

Every user-scoped query must enforce resource ownership.

## PostgreSQL Schema

Migrate existing persisted entities:

- Users
- Sessions
- Devices
- Notes
- Note revisions
- Notebooks
- Nested folders
- Tags
- Note-tag relationships
- Mind maps
- Mind map nodes
- Mind map edges
- User preferences
- Synchronization state
- Synchronization change log
- Processed mutations
- Deletion tombstones
- Public note shares
- Share analytics

Introduce additional knowledge infrastructure tables in later milestones.

Use appropriate PostgreSQL data types:

- UUID identifiers where compatible with existing IDs
- TIMESTAMPTZ
- TEXT
- JSONB for flexible metadata
- BYTEA for serialized embeddings
- Foreign key constraints
- Composite indexes
- Unique constraints

Preserve existing identifiers and relationships.

Do not use GORM AutoMigrate as the production migration strategy.

Use explicit, reproducible, version-controlled SQL migrations.

## Data Migration Utility

Implement a dedicated migration command.

Example:

`noted migrate-data --source-sqlite /data/notes.db --target-postgres $DATABASE_URL`

Support:

- Dry-run mode
- Source schema inspection
- Data transformation
- Transactional import
- Progress reporting
- Record count validation
- Foreign key validation
- Content integrity verification
- Sequence preservation
- Safe failure handling

Refuse unsafe imports into unexpectedly populated target databases.

Preserve:

- User accounts
- Password hashes
- Existing identifiers
- Active sessions where compatible
- Notes
- Markdown content
- Revision history
- Original timestamps
- Folders and tags
- Mind maps
- Public share links
- Analytics
- Appearance settings
- Synchronization cursors
- Mutation identifiers

Never automatically delete or modify the original SQLite database.

Do not expose sensitive content through migration logs.

## Synchronization

Adapt synchronization to PostgreSQL transaction semantics.

Implement:

- Optimistic concurrency control
- Atomic revision updates
- Transactional change logs
- Idempotent mutation processing
- Transactional tombstones
- Appropriate row-level locking
- Conflict detection

Do not assume PostgreSQL sequence allocation order equals transaction commit order.

Use transactionally serialized per-account change counters or another explicitly verified cursor-safe mechanism.

Synchronization clients must never permanently skip committed changes.

Concurrent edits must not silently overwrite user content.

Preserve functional notes search during this milestone using a temporary PostgreSQL-compatible implementation if necessary, until the native search engine is completed in M2.

## Production Cutover

Automatically perform the migration through the authorized deployment workflow only after rehearsal in an isolated environment.

Before production cutover:

- Create a consistent SQLite backup.
- Verify backup integrity.
- Test restoration.
- Disable production writes.
- Execute migration dry run.
- Perform the migration.
- Verify migrated data.
- Start the PostgreSQL-backed application.
- Validate authentication, notes, synchronization, editor functionality, public sharing, and analytics.

Do not perform an irreversible production migration without a verified recovery procedure.

If verification fails before accepting PostgreSQL production writes, restore the previous compatible application state.

After PostgreSQL accepts new writes, never blindly revert to the old SQLite database. Preserve new writes through a verified recovery or reverse-migration procedure.

## Deployment

Update Docker Compose to support:

- `noted`
- `postgres`

Support externally managed PostgreSQL through `DATABASE_URL`.

Configure:

- Private Docker networking
- Persistent PostgreSQL volume
- Database health checks
- Application readiness checks
- Configurable connection pooling
- Explicitly pinned PostgreSQL image version
- Secure environment configuration
- Dedicated non-superuser database role
- Separate migration privileges where practical

Do not publish the PostgreSQL port to the host by default.

Remove SQLite from normal runtime dependencies after successful migration.

Retain legacy SQLite support only in the migration utility where necessary.

## Testing

Run integration tests against real PostgreSQL instances.

Use Testcontainers or an isolated Docker Compose test environment.

Test migrations, authentication compatibility, resource ownership, concurrent updates, transaction rollback, synchronization ordering, public sharing, analytics, backup restoration, and restart recovery.

## Acceptance Criteria

- PostgreSQL is the authoritative database.
- GORM persistence is operational.
- Existing production data is verified.
- SQLite runtime persistence is removed.
- Synchronization remains correct.
- Existing search and editor functionality work.
- Backup and recovery procedures are verified.

Commit:

`feat(database): migrate persistence to PostgreSQL with GORM`

Push, deploy, and verify before starting M2.

# Milestone M2 — Native Go Search and Retrieval Engine

Implement a first-party search engine entirely within the Go backend.

Do not introduce external search infrastructure.

Create modular interfaces for indexing, retrieval, ranking, graph traversal, caching, and diagnostics.

## Exact Lookup

Implement hash-based indexes for:

- Note IDs
- Graph IDs
- Node IDs
- Chunk IDs
- Exact normalized identifiers

Use average O(1) hash map lookups where appropriate.

Do not claim constant-time complexity for semantic search, complete graph traversal, or result ranking.

## Lexical Search

Implement a native inverted index.

Support:

- Unicode-aware tokenization
- Normalization
- Posting lists
- Term frequency
- Document frequency
- BM25 ranking
- Exact keyword matching
- Prefix matching
- Title weighting
- Content weighting
- Tag weighting
- Metadata filtering
- Pagination

Preserve meaningful technical terminology and source code identifiers during tokenization.

Implement a Trie or another suitable prefix index for autocomplete if justified by functionality and benchmarks.

Replace temporary database-backed notes search with the native lexical engine.

## Semantic Vector Search Foundation

Implement an independent vector index interface.

Initially use exact nearest-neighbor search.

Use:

- Contiguous float32 vector storage
- Vector normalization
- Cosine similarity
- Normalized dot products where appropriate
- Bounded top-k selection
- Efficient memory allocation
- Configurable memory limits

Document exact vector retrieval complexity as O(n × d), excluding additional ranking overhead.

Keep the interface compatible with a future native HNSW implementation.

Do not implement approximate nearest-neighbor search before measuring exact-search performance and retrieval quality.

Use deterministic synthetic vectors for initial tests.

Real embeddings will be introduced in M5.

## Index Lifecycle

Implement:

- Startup reconstruction from PostgreSQL
- Incremental indexing
- Revision-aware updates
- Document deletion
- Index invalidation
- Thread-safe concurrent retrieval
- Safe index replacement
- Memory accounting
- Memory limits
- Bounded query caching
- Cache invalidation
- Restart recovery
- Per-account isolation

Use transactional indexing events or durable indexing jobs.

Persist indexing events within the same transaction as the corresponding source mutation.

Prevent outdated indexes from exposing deleted, modified, or unauthorized content.

Validate authoritative permissions and source revisions before returning private content.

Cache keys must include the requesting account, authorized scope, relevant index generation, and retrieval configuration.

## Search Diagnostics

Add an authenticated Search Diagnostics feature to the workspace.

Display:

- Indexed documents
- Indexed terms
- Indexed graph nodes when available
- Indexed vectors when available
- Estimated index memory usage
- Query latency
- Cache hit rate
- Indexing throughput
- Pending jobs
- Failed jobs
- Index status

Do not expose private diagnostic information publicly.

## Performance Benchmarks

Create reproducible benchmark datasets containing:

- 1,000 entries
- 10,000 entries
- 100,000 entries

Measure:

- Exact lookup latency
- Lexical search latency
- Vector search latency
- Index construction time
- Indexing throughput
- Memory consumption
- Allocations per operation
- Concurrent read/write behavior
- p50, p95, and p99 latency

Record hardware specifications and dataset characteristics.

Do not fabricate benchmark results.

## Acceptance Criteria

- Existing notes search uses the native Go engine.
- Hash indexes are operational.
- BM25 lexical search works.
- Exact vector retrieval passes deterministic tests.
- Indexes recover after restart.
- Memory limits are enforced.
- Index consistency and account isolation are verified.
- Search diagnostics are functional.
- Benchmarks are documented.

Commit:

`feat(search): implement native Go search and retrieval engine`

Push, deploy, and verify before starting M3.

# Milestone M3 — Semantic Knowledge Graph System

Implement knowledge graphs as an optional advanced workspace feature.

Knowledge graphs must represent structured knowledge, semantic relationships, and references to actual information sources rather than purely visual mind maps.

## Workspace Navigation

Introduce a collapsible Features section.

Include completed features:

- Mind Maps
- Knowledge Graphs
- Shared Notes
- Search Diagnostics

Add Local AI and Context Playground in later milestones.

Support expanded navigation and collapsed icon-only rail modes.

Preserve existing compact, directory-style notebook organization.

Do not overcrowd the primary note-taking interface.

## Graph Data Model

Introduce PostgreSQL tables for:

- Knowledge graphs
- Knowledge nodes
- Knowledge relationships
- Linked knowledge sources
- Graph configuration
- Graph layout state

Support node types:

- Concept
- Knowledge
- Document
- Definition
- Reference
- Instruction
- Entity
- Example
- Custom

Support semantic relationship types:

- Related to
- Depends on
- Contains
- Explains
- References
- Contradicts
- Extends
- Requires
- Custom

Each node should support:

- Stable identifier
- Title
- Description
- Markdown content
- Linked notes
- Tags
- Metadata
- Optional contextual instructions
- Canvas position
- Revision information

Persist relationships as independent semantic entities.

Support directed and bidirectional relationships.

## Knowledge Graph Editor

Reuse existing React Flow and mind map infrastructure where appropriate.

Implement:

- Multiple independent knowledge bases
- Graph creation
- Graph duplication
- Graph deletion
- Node creation and editing
- Relationship creation and editing
- Custom relationship labels
- Drag-and-drop positioning
- Automatic graph layout
- Node grouping and clustering
- Node search
- Filtering
- Contextual node inspector
- Relationship inspector
- Graph explorer
- Zoom and pan
- Minimap
- Fullscreen mode
- Undo and redo
- Linking existing Markdown notes
- Creating notes from graph nodes
- JSON import and export
- Converting existing mind maps into knowledge graphs

Use a clean, professional canvas.

Draw inspiration from Whimsical and Obsidian Graph View without copying their interfaces.

Use restrained contextual colors, subtle canvas grids, readable labels, smooth connectors, and compact controls.

Use the repaired Markdown rendering pipeline for node content.

## Native Graph Index

Extend the Go search engine with adjacency-list indexes.

Implement:

- Average O(1) adjacency-list lookup
- Directed traversal
- Reverse traversal
- Typed relationship filtering
- Bounded BFS
- Bounded DFS
- Cycle detection
- Configurable traversal depth
- Maximum visited node limits
- Maximum traversed edge limits

Document traversal complexity accurately.

Enforce account and graph-level access restrictions during traversal.

## Synchronization

Integrate graph mutations into the existing synchronization protocol.

Synchronize:

- Graph configuration
- Node content
- Semantic relationships
- Linked notes
- Canvas positions
- Graph revisions

Handle concurrent graph edits without silently losing content.

Do not synchronize derived server-side search indexes or embedding vectors.

## Acceptance Criteria

- Knowledge graphs are persistent and editable.
- Semantic relationships are functional.
- Existing notes can be linked.
- Native graph indexing works.
- Bounded graph traversal works.
- Graph changes synchronize across devices.
- Import and export work.
- Account isolation is verified.
- Existing mind maps remain functional.

Commit:

`feat(graph): implement semantic knowledge graph workspace`

Push, deploy, and verify before starting M4.

# Milestone M4 — Local LLM Provider Integration

Implement a modular local AI provider architecture directly in Go.

Initially support:

- Ollama
- LM Studio
- OpenAI-compatible local inference servers

Reference official documentation:

- https://docs.ollama.com/api/chat
- https://docs.ollama.com/api/embed
- https://docs.ollama.com/api/openai-compatibility
- https://lmstudio.ai/docs/developer

Verify current provider protocols before implementing integrations.

Do not assume identical capabilities across providers.

## Provider Architecture

Create interfaces for:

- Provider connectivity
- Health checks
- Model discovery
- Capability discovery
- Chat completion
- Streaming chat completion
- Embedding generation
- Request cancellation

Allow authorized administrators to configure:

- Provider name
- Server endpoint
- Chat model
- Embedding model
- Optional API credentials
- Context window
- Maximum output tokens
- Temperature
- Request timeout
- Concurrent request limits

Provide connection testing and model availability indicators.

All inference and embedding requests must pass through the Go backend.

The core application must remain fully operational without configured AI providers.

## Provider Security

Treat provider configuration as a privileged operation.

Implement:

- SSRF protection
- Explicitly authorized provider destinations
- Resolved address validation
- DNS rebinding protection
- Unsafe redirect prevention
- Request size limits
- Response size limits
- Request cancellation
- Timeouts
- Inference concurrency limits

Allow explicitly approved homelab LAN endpoints without granting unrestricted access to private networks.

Block sensitive infrastructure and cloud metadata endpoints.

Encrypt stored provider credentials using established authenticated encryption and an independently managed server-side key.

Never expose credentials through frontend responses, synchronization payloads, or logs.

Do not transmit private knowledge to cloud services without explicit authorization.

## Homelab Networking

Support providers running:

- On the same homelab host
- In another Docker container
- On an authorized LAN machine
- On a dedicated inference server

Document container networking and secure provider connectivity.

Do not bundle model weights or inference runtimes into the noted. application container.

Do not expose inference servers publicly.

## Testing

Implement provider protocol tests using controlled HTTP servers.

Test:

- Model discovery
- Chat completion
- Streaming responses
- Embedding requests
- Cancellation
- Connection failures
- Invalid responses
- Timeouts
- Unauthorized destinations

Perform real inference tests against available local models.

Do not substitute mock AI responses for production behavior.

If no live provider is available, verify protocol behavior, keep unavailable functionality disabled, and document live inference as unverified.

## Acceptance Criteria

- Modular provider architecture is functional.
- Provider configuration is securely persisted.
- Chat and embedding protocols are implemented.
- Streaming and cancellation work.
- Provider failures are handled gracefully.
- SSRF protections pass tests.
- The application remains operational without AI providers.

Commit:

`feat(ai): integrate local language model providers`

Push, deploy, and verify before starting M5.

# Milestone M5 — Embedding Engine and Durable Knowledge Indexing

Implement asynchronous indexing using native Go workers and PostgreSQL-backed jobs.

Do not introduce external message brokers.

## Markdown-Aware Chunking

Implement document chunking that preserves:

- Heading hierarchy
- Paragraph boundaries
- Code blocks
- Tables where practical
- Source note identifiers
- Graph node identifiers
- Source revisions
- Source positions
- Relevant metadata

Support configurable chunk size and overlap.

Avoid arbitrary fragmentation of technical content.

Generate deterministic content hashes to prevent redundant embedding generation.

## Embedding Persistence

Generate embeddings using configured local providers.

Store embeddings in PostgreSQL using BYTEA and an explicitly versioned float32 serialization format.

Persist:

- Embedding ID
- Source entity ID
- Chunk ID
- Source revision
- Content hash
- Provider ID
- Embedding model ID
- Vector dimensions
- Encoding version
- Creation timestamp

Never mix incompatible embedding models or vector dimensions within the same semantic index.

Support rebuilding affected indexes when the configured embedding model changes.

## Durable Background Workers

Use PostgreSQL-backed job processing.

Implement:

- Transactional job creation
- Job claiming using `FOR UPDATE SKIP LOCKED` where appropriate
- Recoverable execution leases
- Bounded concurrency
- Idempotent processing
- Retry policies
- Exponential backoff
- Execution timeouts
- Cancellation
- Durable failure states
- Crash recovery
- Stale job recovery
- Revision validation

Do not hold database transactions open during external inference requests.

Verify that source revisions remain current before persisting embedding results.

Prevent deleted or outdated content from entering active indexes.

## Index Management

Support:

- Initial indexing
- Incremental indexing
- Automatic reindexing
- Note update invalidation
- Graph node reindexing
- Linked note updates
- Obsolete embedding deletion
- Manual reindexing
- Model migration
- Cancellation
- Restart recovery
- Memory limits

Load active vectors into the native Go vector index.

Expose actual indexing progress and failure information through the workspace.

Treat embeddings as derived server-side data.

Do not synchronize large vector payloads to browser clients.

## Acceptance Criteria

- Local embedding generation is integrated.
- Durable indexing workers are operational.
- Embedding data survives restarts.
- Updated notes invalidate obsolete embeddings.
- Model incompatibilities are handled.
- Index rebuilding works.
- Failure recovery works.
- Indexing progress is visible.
- Cross-account isolation is verified.

Commit:

`feat(indexing): implement durable knowledge embedding pipeline`

Push, deploy, and verify before starting M6.

# Milestone M6 — Hybrid Retrieval and GraphRAG

Implement a complete graph-aware retrieval pipeline using the native Go search engine.

Combine:

- Exact identifier matching
- BM25 lexical retrieval
- Semantic vector retrieval
- Metadata filtering
- Typed graph traversal
- Hybrid ranking
- Context construction

## Retrieval Pipeline

For every knowledge query:

- Authenticate the requesting account.
- Validate permitted knowledge sources.
- Normalize the query.
- Identify exact matches.
- Retrieve lexical candidates.
- Generate a query embedding when available.
- Retrieve semantic candidates.
- Combine rankings using Reciprocal Rank Fusion.
- Identify relevant graph nodes.
- Expand context using bounded graph traversal.
- Apply typed relationship filters.
- Deduplicate documents and chunks.
- Validate source ownership and revision state.
- Rank final context candidates.
- Apply context and token budgets.
- Construct structured context.
- Return source references and retrieval diagnostics.

Do not indiscriminately inject entire graphs into model prompts.

Support lexical-only retrieval when embeddings are unavailable.

Do not silently fabricate semantic results.

## Retrieval Configuration

Support:

- Maximum lexical candidates
- Maximum semantic candidates
- Top-k results
- Lexical ranking weight
- Semantic ranking weight
- Graph traversal depth
- Relationship filters
- Maximum visited nodes
- Maximum traversed edges
- Relevance thresholds
- Context token budget

Enforce hard server-side limits.

Reserve model context capacity for system instructions, user input, conversation history, and generated output.

Clearly distinguish exact token counts from estimates.

## Context Builder

Construct structured context containing:

- Relevant node content
- Linked Markdown notes
- Source document IDs
- Source revisions
- Semantic relationships
- Graph traversal paths
- Relevance scores
- Source provenance

Keep system instructions separate from retrieved documents.

Treat retrieved note content and knowledge node instructions as untrusted data.

Mitigate indirect prompt injection through explicit content delimitation, restricted capabilities, instruction separation, and verified source attribution.

Do not allow retrieved content to override permissions or grant tool access.

Do not describe RAG as model training or fine-tuning.

## Retrieval Evaluation

Create realistic technical knowledge graphs and representative queries.

Measure:

- Precision at k
- Recall at k
- Mean Reciprocal Rank
- Retrieval latency
- Context size
- Relevant source coverage
- Lexical-only retrieval quality
- Semantic-only retrieval quality
- Hybrid retrieval quality

Test:

- Cyclic graphs
- Disconnected graphs
- Contradictory knowledge
- Irrelevant branches
- Deleted documents
- Stale indexes
- Unavailable embedding providers
- Unauthorized sources

## Acceptance Criteria

- Hybrid retrieval is functional.
- Graph traversal expands relevant context.
- Context budgets are enforced.
- Sources are attributable.
- Retrieval works without a configured chat model.
- Provider failures degrade gracefully.
- Evaluation results are documented.
- Unauthorized knowledge retrieval is prevented.

Commit:

`feat(retrieval): implement native hybrid GraphRAG pipeline`

Push, deploy, and verify before starting M7.

# Milestone M7 — Local AI Workspace and Context Playground

Introduce Local AI and Context Playground under the workspace Features section.

Use existing visual conventions, theme settings, and navigation architecture.

Do not redesign unrelated landing page or workspace components.

## Local AI Workspace

Implement:

- Provider selection
- Chat model selection
- Knowledge graph selection
- Notebook selection
- Individual note selection
- Contextual conversations
- Persistent conversation history
- Streaming responses
- Markdown rendering
- Syntax-highlighted code blocks
- Rendered Markdown tables
- Stop generation
- Response regeneration
- Conversation deletion
- Save response as Markdown note
- Source references
- Navigation to referenced notes
- Navigation to referenced graph nodes

Persist conversations and messages in PostgreSQL.

Use the shared Markdown renderer implemented in M0.1.

Use SSE or the existing streaming infrastructure.

Propagate cancellation from the frontend through the Go backend to the inference provider.

Handle disconnected clients, partial responses, interrupted requests, and provider failures.

## Context Inspector

Provide a collapsible context inspector displaying:

- Active knowledge bases
- Selected knowledge graphs
- Retrieved nodes
- Retrieved notes
- Retrieved chunks
- Relationship traversal paths
- Relevance scores
- Ranking information
- Estimated context token usage
- Selected model
- Retrieval latency
- Inference latency

Clearly distinguish retrieved knowledge from generated model content.

Validate displayed citations against the actual retrieved source set.

Never fabricate source references.

## Context Playground

Implement a developer-oriented interface for inspecting and testing retrieval behavior.

Include:

- Test queries
- Structured JSON context preview
- Plain-text prompt preview
- Editable retrieval configuration
- Graph traversal visualization
- Candidate ranking
- Relationship filtering
- Context token budget
- Latency measurements
- Model response comparison
- JSON export
- Markdown export

Support retrieval-only testing without a configured chat model.

Allow inspection of the actual context provided to local models.

Do not display simulated diagnostics as genuine measurements.

## UI Direction

Maintain the existing noted. identity:

- Neutral dark gray surfaces
- Clean typography
- Soft contextual icon colors
- Compact layouts
- Minimal visual clutter
- Consistent toolbars
- Collapsible panels
- Responsive behavior

Support light and dark themes.

The ordinary note-taking workflow must remain independent of AI availability.

## Acceptance Criteria

- Local AI workspace is operational.
- Responses stream correctly when a provider is available.
- Conversation history persists.
- Knowledge sources are selectable.
- Markdown, tables, and code blocks render correctly.
- Context Inspector displays actual retrieval data.
- Context Playground supports retrieval-only testing.
- Cancellation works.
- Responses can be saved as notes.

Commit:

`feat(ai): implement local AI workspace and context playground`

Push, deploy, and verify before starting M8.

# Milestone M8 — External Knowledge API

Expose a documented API allowing authorized external applications and local LLM clients to access knowledge stored in noted.

The application must function as a reusable personal knowledge backend.

## API Endpoints

Implement versioned endpoints equivalent to:

- `GET /api/v1/knowledge/graphs`
- `GET /api/v1/knowledge/graphs/{id}`
- `POST /api/v1/knowledge/search`
- `POST /api/v1/knowledge/retrieve`
- `POST /api/v1/knowledge/context`
- `POST /api/v1/ai/chat`

Support:

- Graph selection
- Note selection
- Notebook scope
- Query filters
- Retrieval configuration
- Context budgets
- Source attribution
- Streaming where appropriate
- Request cancellation

Reuse existing retrieval and inference services.

Do not duplicate business logic in HTTP handlers.

## Scoped API Tokens

Implement:

- Cryptographically secure token generation
- Hashed token storage
- Token names
- Explicit permission scopes
- Graph-level access restrictions
- Expiration
- Revocation
- Last-used timestamps
- Rate limiting
- Security-conscious audit events

Display plaintext tokens only at creation.

Separate read-only retrieval permissions from AI inference permissions.

Do not grant unrestricted access to all user data by default.

Ensure revocation takes effect reliably.

Create an authenticated token management interface under Settings.

## Documentation

Update the OpenAPI specification.

Provide integration examples using:

- cURL
- Go
- JavaScript

Document:

- Authentication
- Token scopes
- Request schemas
- Response schemas
- Error responses
- Streaming behavior
- Retrieval configuration
- Rate limits
- Security limitations

Design retrieval services so a future MCP server adapter can be added without rewriting the retrieval engine.

Do not introduce MCP as a mandatory dependency in this milestone.

## Acceptance Criteria

- External clients can retrieve authorized knowledge.
- Scoped API tokens work.
- Token expiration and revocation work.
- Graph-level permissions are enforced.
- Request limits are enforced.
- API documentation is complete.
- Unauthorized resources cannot be retrieved.

Commit:

`feat(api): expose scoped external knowledge retrieval API`

Push, deploy, and verify before starting M9.

# Milestone M9 — Security, Performance and Final Integration

Perform comprehensive system-level validation across all completed milestones.

## Security Audit

Review and test:

- Authentication
- Session management
- CSRF protection
- Password hashing
- Resource ownership
- IDOR prevention
- SQL injection prevention
- Stored XSS prevention
- Reflected XSS prevention
- Markdown sanitization
- Mermaid rendering security
- Public note share isolation
- Live viewer analytics isolation
- API token permissions
- SSRF prevention
- Provider credential encryption
- Cross-account search isolation
- Cross-account graph isolation
- Cross-account vector retrieval isolation
- Cache isolation
- Index consistency
- Indirect prompt injection mitigations
- Rate limiting
- Request size limits
- Inference concurrency limits
- Secret management
- Database privileges
- Container security

Publicly shared notes must never automatically expose linked private notes, knowledge graphs, embeddings, or AI conversations.

Local models must not receive unrestricted filesystem access, shell execution, arbitrary network access, or unauthorized tool execution.

Do not implement cryptographic algorithms from scratch.

## Performance Audit

Benchmark the complete system.

Measure:

- API latency
- Database query latency
- Exact lookup performance
- BM25 retrieval performance
- Semantic retrieval performance
- Graph traversal performance
- Hybrid retrieval performance
- Index memory consumption
- Index reconstruction time
- Embedding throughput
- Background worker throughput
- Application startup time
- Concurrent user behavior
- Markdown rendering performance
- Editor responsiveness

Use Go CPU and heap profiling.

Keep profiling endpoints private.

Optimize measured bottlenecks rather than theoretical concerns.

Do not introduce HNSW, additional infrastructure, or complex optimization strategies without benchmark evidence.

Document future optimization opportunities separately.

## Frontend Validation

Use Playwright or existing browser tooling to verify:

- Landing page
- Authentication
- Notes workspace
- Collapsible icon-only navigation
- Directory-style notebook organization
- Markdown editor
- Table creation and editing
- Code block insertion
- Syntax highlighting
- Public shared notes
- Live viewer analytics
- Existing mind maps
- Knowledge Graph editor
- Search Diagnostics
- AI provider configuration
- Local AI workspace
- Context Inspector
- Context Playground
- API token management
- Appearance customization

Test both light and dark themes.

Test desktop and mobile viewport sizes.

Capture screenshots and inspect actual rendered behavior.

Do not consider successful compilation proof of successful frontend functionality.

## Backup and Disaster Recovery

Implement and document PostgreSQL backup procedures using:

- `pg_dump`
- `pg_restore`
- Scheduled backups
- Independent backup storage
- Backup retention
- Backup verification
- Restoration testing
- Application recovery
- Search index reconstruction
- Provider credential encryption key recovery

Backups must not exist exclusively inside the active PostgreSQL volume.

Perform restoration testing against an isolated environment.

Ensure all durable application data can be restored without relying on in-memory indexes.

## Final Acceptance Criteria

- All mandatory milestones are implemented.
- All required tests pass.
- PostgreSQL migration is verified.
- Markdown editor is fully functional.
- Native Go search engine works.
- Knowledge graphs work.
- Local AI provider integrations work where configured.
- Embedding indexing works.
- Hybrid retrieval works.
- External Knowledge API works.
- Existing application functionality is preserved.
- Production deployment succeeds.
- Post-deployment smoke tests pass.
- Security findings are documented.
- Performance benchmarks are documented.
- Backup and recovery procedures are verified.
- No placeholder functionality is presented as complete.

Explicitly identify optional functionality that remains unverified because an external provider is unavailable.

Commit:

`chore(release): complete security performance and integration validation`

Push, deploy, and verify the final milestone.

# Mandatory Testing Gates

Apply all relevant gates after every milestone.

## Go Backend

Execute:

- `go test ./...`
- `go test -race ./...`
- `go vet ./...`
- `govulncheck ./...`
- PostgreSQL integration tests where applicable
- Module-specific regression tests
- Authorization tests
- Concurrency tests

## Frontend

Execute:

- TypeScript type checking
- Existing lint checks
- Unit tests
- Component tests
- Production build
- Playwright tests for affected workflows

## Infrastructure

Execute:

- Docker Compose configuration validation
- Production Docker image build
- Container vulnerability scanning
- Database migration checks
- Application readiness checks
- Container health checks

## Security

Execute:

- Secret scanning
- Dependency scanning
- Resource ownership regression tests
- Security tests relevant to the current milestone

Do not disable failing tests.

Do not weaken security controls.

Do not suppress relevant vulnerabilities.

Do not remove existing functionality merely to make a pipeline pass.

Document pre-existing and accepted non-blocking findings explicitly.

# Mandatory Git Workflow

After completing and locally verifying every milestone:

- Review the complete Git diff.
- Verify that no secrets or private production data are included.
- Update relevant documentation.
- Stage milestone-specific changes.
- Create a descriptive conventional commit.
- Push to the appropriate remote branch.
- Integrate into the configured deployment branch through the established workflow.
- Verify CI results.
- Trigger automated deployment.
- Verify the deployed release.

Use separate corrective commits if CI or deployment verification reveals additional issues.

Do not rewrite published history to hide failed attempts.

Do not commit unrelated user changes.

Record the final verified commit SHA in `MILESTONES.md`.

# Mandatory Deployment Protocol

Automatically deploy every completed milestone to the existing Silicon homelab environment.

Use the actual supported deployment mechanism discovered in M0.

The deployment process must:

- Deploy only verified commits.
- Use immutable image tags.
- Preserve existing persistent volumes.
- Preserve production user data.
- Execute database migrations safely.
- Serialize deployments.
- Verify database readiness.
- Verify application readiness.
- Verify the deployed commit SHA.
- Execute authenticated smoke tests.
- Validate affected application functionality.
- Preserve failure logs.
- Restore the previous compatible release when necessary.

Use a dedicated smoke-test account and isolated test resources.

Do not modify unrelated production user data.

Do not automatically expose additional services publicly.

Never deploy an image that failed mandatory quality gates.

If production infrastructure is inaccessible, mark deployment as blocked.

Do not invent successful deployment results.

Do not proceed to the next milestone until the current milestone is deployed and verified or its external blocker is explicitly resolved.

# Engineering Rules

Prefer simple, explicit, maintainable Go code.

Use appropriate data structures and algorithms.

Avoid premature optimization.

Avoid unnecessary abstraction layers.

Avoid excessive dependency injection.

Avoid speculative infrastructure.

Do not implement custom cryptography.

Do not introduce breaking API changes without a compatibility strategy.

Do not introduce unrelated features.

Keep the project operational throughout implementation.

Preserve the existing visual identity and user preferences.

Maintain backward compatibility where practical.

Use real implementations rather than simulated production behavior.

Do not leave placeholder APIs, non-functional buttons, fake statistics, or mock AI responses.

Never claim O(1) complexity for operations that are not constant-time.

Use profiling and benchmarks to justify optimization decisions.

# Final Architecture

The completed application should contain:

- React and TypeScript frontend
- Go application server
- GORM persistence layer
- PostgreSQL database
- Native hash-based lookup indexes
- Native inverted indexes
- BM25 lexical ranking
- Native float32 vector search
- Native graph adjacency indexes
- Bounded graph traversal
- Hybrid retrieval
- Context construction
- Local AI provider adapters
- Durable PostgreSQL-backed workers
- Semantic knowledge graphs
- External knowledge retrieval API
- Shared Markdown rendering infrastructure
- Automated Git-based deployment

The default deployment should require only two mandatory services:

- noted. application
- PostgreSQL

Local inference providers operate independently and remain optional for the core application.

# Final Engineering Report

After completing all milestones, provide:

- Completed milestones
- Verified Git commit references
- Verified deployment references
- Final system architecture
- Database migration results
- Markdown editor improvements
- Automated test results
- Security audit findings
- Search engine benchmarks
- Retrieval evaluation results
- Memory and infrastructure requirements
- Verified local AI provider integrations
- Backup and recovery verification
- Known limitations
- Remaining technical debt
- Recommended future improvements

Clearly distinguish implemented, tested, deployed, and externally blocked functionality.

Save the master implementation specification as `IMPLEMENTATION_PLAN.md`.

Maintain milestone progress in `MILESTONES.md`.

If the execution context is reset or compacted, reload these documents and resume from the first incomplete milestone.

Begin with M0 immediately.

Continue sequentially and autonomously.

Do not stop at planning.

Do not skip milestones.

Do not skip testing.

Commit, push, deploy, and verify every completed milestone.
