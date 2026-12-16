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

## Release security

Candidate workflows have read-only repository permissions and use disposable test data. The release gates cover Go and npm dependencies, repository history, and high and critical findings in the runtime image. Keep credentials out of Git and runner logs. The public GitHub workflow has access only to build-time inputs. Silicon's GitHub integration holds its own deployment credentials.

The `create-user` operator command requires filesystem access to the existing database and reads passwords from redirected standard input. Use a protected credential file or secret-store pipe and keep passwords out of shell arguments and image layers. The dedicated smoke account has ordinary workspace permissions. Keep its credential separate from the Silicon operator's credentials.
