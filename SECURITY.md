# Security model

noted uses native accounts with Argon2id and a unique random salt per password. Sessions use opaque random 256-bit tokens. PostgreSQL stores their SHA-256 digests. Production cookies use the `__Host-` prefix with `HttpOnly`, `Secure`, and `SameSite=Lax`. Sessions have a 30-day absolute lifetime. Login replaces the presented session. Password changes revoke existing sessions and issue a fresh one.

Every protected API operation derives the owner from the validated server session. State-changing browser requests require a custom same-origin header, validate the Origin when present, and reject cross-site Fetch Metadata. The API does not grant cross-origin access. Login, registration, password changes, and deletion are rate limited. Forwarded IP headers affect rate limiting only when the immediate peer falls inside `TRUSTED_PROXIES`.

Notes, graphs, and preferences are readable by the application server and anyone who can access the PostgreSQL volume or backup. The application does not provide end-to-end encryption or built-in disk encryption. Protect the host, volume, and backups, and use HTTPS. Ordinary logs include operational metadata without request bodies, account credentials, or private note content.

Raw Markdown HTML is disabled. The renderer sanitizes the Markdown tree, validates link and image schemes, uses KaTeX with trust disabled, and sanitizes Mermaid's generated SVG. Remote HTTPS images require a click before the browser loads them. A same-origin Content Security Policy restricts scripts and network connections. Fonts, scripts, and styles are bundled locally. There is no telemetry.

The renderer bounds document trees and diagram size. Code grammars load locally, and highlighted tokens render as React text. Public note task checkboxes are read-only. Table editing and checkbox changes in editable views update the Markdown source through CodeMirror.

Public sharing is opt-in. Anyone who has a valid 256-bit random link can read the fields the owner publishes. Read-only share responses use `no-store` and request that search engines avoid indexing the page. Private navigation, account details, folders, tags, and revision history are outside the public response. Wiki links render as text in shared notes. The server stores the link in PostgreSQL so owners can copy it again, and omits it from account exports. Keep the database, backups, and any proxy logs containing share URLs private. Revocation stops new reads and notifies connected pages, but recipients can retain copies they already made.

Each account has its own IndexedDB database. An authenticated session check selects the database on entry. Requests from an open workspace carry the expected account ID so an old tab cannot write changes into a newly signed-in account. Pending local changes remain available after signing back into the same account on the same browser. Anyone who can inspect the local browser profile directly can access its cached data. For an untrusted or shared OS profile, use a separate browser profile. Export pending changes before clearing browser data.

Permanent note deletion removes the payload, revisions, search entries, and associated share records from queryable data. Sync tombstones and mutation receipts preserve the information needed for offline devices to catch up. PostgreSQL reclaims obsolete row storage through vacuum. Older WAL, backups, exports, filesystem snapshots, and device copies may retain the payload. Protect the database and its backups with storage access controls and encryption where available.

Search and its diagnostics use the account derived from the authenticated session. In-memory search indexes hold derived terms and account-scoped metadata. Result caches hold ranked IDs and revisions for the one account and index generation. Search rechecks source ownership, active state, and revision in the same read-only database snapshot before returning private notes. The application uses bounded search requests, index budgets, and account eviction. Standard logs omit search text, indexed terms, and cached IDs.

Knowledge graph records and traversal use the authenticated owner and graph ID. Composite foreign keys scope relationships, note links, and tag associations to that owner. Cross-account source IDs are rejected. The graph API bounds payloads, graph size, and traversal work. Public note responses omit private graphs, covered sources, metadata, and instructions. Markdown in graph nodes uses the same sanitizer as notes.

Local AI is opt-in and limited to the configured administrator emails. The server restricts provider destinations to exact origins authorized by the operator, checks named destinations against explicit address pins on each dial, blocks sensitive metadata and link-local destinations, and rejects redirects. Credentials are encrypted with AES-256-GCM under an independently managed key and bound to the account, provider ID, and origin. Settings responses omit credential bytes. The native Ollama adapter rejects advertised cloud-backed aliases. Operators control what approved inference servers do with requests and should run them in local-only mode.

Inference accepts bounded text messages and returns text or vectors. Provider failures are returned as fixed application errors. Prompts, output, and upstream errors are excluded from application logs. Per-provider and process-wide concurrency budgets, request cancellation, and bounded reads protect the application and the inference service. Local inference providers operate independently from the database and note-sharing surfaces.

Knowledge indexing requires an explicit account profile and an approved local embedding model. The worker reads sources by authenticated owner and checks the profile generation, job lease, and revision before storing derived data. Old vectors become ineligible at the source commit. PostgreSQL backups may include chunk text and vectors, which require the same protections as notes. Active and pending vector data is excluded from browser synchronization.

## Release security

Candidate workflows have read-only repository permissions and use disposable test data. The release gates cover Go and npm dependencies, repository history, and high and critical findings in the runtime image. Keep credentials out of Git and runner logs. The public GitHub workflow has access only to build-time inputs. Silicon's GitHub integration holds its own deployment credentials.

The `create-user` operator command requires filesystem access to the existing database and reads passwords from redirected standard input. Use a protected credential file or secret-store pipe and keep passwords out of shell arguments and image layers. The dedicated smoke account has ordinary workspace permissions. Keep its credential separate from the Silicon operator's credentials.

## Knowledge retrieval

Workspace retrieval uses an authenticated session and the same-origin write header. Explicit source identifiers are checked inside the account. Semantic selection, graph expansion, and final materialization use owner-scoped PostgreSQL queries. Deleted and archived notes are excluded. Graph relationship paths are drawn from the authorized revision, and node instructions are excluded from the retrieval context. The server returns query excerpts as untrusted Markdown. Future model callers must preserve that distinction when building messages. Queries are sent only to the selected local embedding model under the existing provider destination policy. The endpoint returns no provider credentials and has bounded request, candidate, concurrency, time, and context sizes.

## Local AI workspace

Conversation routes use authenticated workspace ownership checks. Generating or comparing responses also requires Local AI administrator access and an account-owned provider. The server validates any alternate model against local discovery and aborts a planned call if saved provider settings have changed. System instructions are separate from the JSON-encoded question and untrusted context. Chat requests grant models no tools, filesystem access, or independent knowledge permissions. The Context Inspector uses verified retrieval references rather than interpreting generated text as citations.

Generated responses and questions persist in the same PostgreSQL database as notes. A generated response or a saved Markdown note can contain text from its sources and remains separately deletable. Historical retrieval records store references and scores with excerpt text omitted. Active conversation content is included in account exports and protected backups. No conversation data is sent to a provider until a user initiates generation or comparison.

## Password recovery

An optional SMTP relay delivers eight-digit codes that expire in ten minutes. The unauthenticated request queues the same acknowledgement for registered and unregistered addresses. Recovery limits include five attempts per code, one delivery per minute and four per hour per account, and separate trusted-proxy-aware IP limits. PostgreSQL stores keyed SHA-256 digests bound to the account, issuance nonce, and current credential. Codes are consumed atomically with the Argon2id password update and revocation of existing sessions. A user must sign in again. [OWASP password recovery guidance](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html).

Only the configured SMTP relay receives the recipient and plaintext code. Submission uses certificate-verified TLS. Codes, secrets, and recipient addresses are excluded from application logs. The reset key is kept in the application environment separately from database backups and other service keys. If delivery is interrupted, the user can request another code after the cooldown.

## Knowledge API tokens

API tokens are a separate bearer credential. The app stores SHA-256 digests of random 256-bit secrets and emits the plaintext only when the owner creates a token. Granted graph, notebook, and note scopes are checked during retrieval and before exposing content. Explicitly granting a graph includes its active linked notes. Token use, issuance, revocation, and model access remain account-scoped. `ai:chat` requires Local AI authorization, and contextual inference also requires `knowledge:read`. Chat has no tool execution or filesystem permissions. Account deletion removes its tokens, and token revocation is independent from browser session management.

The token service limits use per token and per client address. The audit log records token IDs and action names without tokens, queries, or private context. Revocation blocks subsequent requests and is rechecked during external model streams. Deploy over HTTPS and treat API integration logs, local secret files, and captured Markdown as private. [Knowledge API usage](KNOWLEDGE_API.md).

## Final security review

The release checks cover password hashing and session rotation, cookie attributes, CSRF, cross-account access, durable sync conflict handling, public share protection, search and graph isolation, provider destination pinning, encrypted provider credentials, bounded inference, and bearer grants and revocation. Browser checks cover GFM sanitization, unsafe URLs, sanitized Mermaid, read-only public rendering, and private-vs-public navigation. Transport and payload checks apply the same size limit and error response to both known-length and streamed JSON bodies.

Retrieved Markdown is untrusted input even when a local model receives it. Source attribution comes from server records, and the inference integration offers no tool calls. A local model can still follow malicious instructions in a source and produce misleading text. Review important outputs against their sources.

The Docker application runs as a non-root UID and has no Docker socket access. The production PostgreSQL runtime role was verified to have no superuser, database creation, role creation, replication, or row-security bypass privilege. Backup administration is a host operation. Scheduled archives use an encryption-only keyring on the server. The separately stored recovery key successfully decrypted an off-host archive in an isolated keyring. Raw dumps used for a drill require protected temporary storage and prompt cleanup.

Performance profiles were captured with test binaries and synthetic data. The public router has no profiling routes. See [the release performance report](PERFORMANCE.md) and [milestone results](MILESTONES.md) for measured limits and deployment evidence.
