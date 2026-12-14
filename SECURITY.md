# Security model

noted uses native accounts with Argon2id and a unique random salt per password. Sessions use opaque random 256-bit tokens. SQLite stores their SHA-256 digests. Production cookies use the `__Host-` prefix with `HttpOnly`, `Secure`, and `SameSite=Lax`. Sessions have a 30-day absolute lifetime. Login replaces the presented session. Password changes revoke existing sessions and issue a fresh one.

Every protected API operation derives the owner from the validated server session. State-changing browser requests require a custom same-origin header, validate the Origin when present, and reject cross-site Fetch Metadata. The API does not grant cross-origin access. Login, registration, password changes, and deletion are rate limited. Forwarded IP headers affect rate limiting only when the immediate peer falls inside `TRUSTED_PROXIES`.

Notes, graphs, and preferences are readable by the application server and anyone who can access the SQLite volume or backup. The application does not provide end-to-end encryption or built-in disk encryption. Protect the host, volume, and backups, and use HTTPS. Ordinary logs include operational metadata without request bodies, account credentials, or private note content.

Raw Markdown HTML is disabled. The renderer sanitizes the Markdown tree, validates link and image schemes, uses KaTeX with trust disabled, and sanitizes Mermaid's generated SVG. Remote HTTPS images require a click before the browser loads them. A same-origin Content Security Policy restricts scripts and network connections. Fonts, scripts, and styles are bundled locally. There is no telemetry.

The renderer bounds document trees and diagram size. Code grammars load locally, and highlighted tokens render as React text. Public note task checkboxes are read-only. Table editing and checkbox changes in editable views update the Markdown source through CodeMirror.

Public sharing is opt-in. Anyone who has a valid 256-bit random link can read the fields the owner publishes. Read-only share responses use `no-store` and request that search engines avoid indexing the page. Private navigation, account details, folders, tags, and revision history are outside the public response. Wiki links render as text in shared notes. The server stores the link in SQLite so owners can copy it again, and omits it from account exports. Keep the database, backups, and any proxy logs containing share URLs private. Revocation stops new reads and notifies connected pages, but recipients can retain copies they already made.

Each account has its own IndexedDB database. An authenticated session check selects the database on entry. Requests from an open workspace carry the expected account ID so an old tab cannot write changes into a newly signed-in account. Pending local changes remain available after signing back into the same account on the same browser. Anyone who can inspect the local browser profile directly can access its cached data. For an untrusted or shared OS profile, use a separate browser profile. Export pending changes before clearing browser data.

Permanent note deletion purges its payload, revisions, search index entries, and associated share records. SQLite secure deletion covers the regular tables and the full-text index. The app attempts to checkpoint and truncate the write-ahead log after each permanent note deletion. A busy reader can delay log truncation. The sync sequence, tombstones, and mutation receipts retain deletion metadata so offline devices can safely catch up. Existing backups, exports, and device snapshots can still contain copies. SQLite can reuse the freed space in its database file.

## Release security

Candidate workflows have read-only repository permissions and use disposable test data. The release gates cover Go and npm dependencies, repository history, and high and critical findings in the runtime image. Keep credentials out of Git and runner logs. The public GitHub workflow has access only to build-time inputs. Silicon's GitHub integration holds its own deployment credentials.

The `create-user` operator command requires filesystem access to the existing database and reads passwords from redirected standard input. Use a protected credential file or secret-store pipe and keep passwords out of shell arguments and image layers. The dedicated smoke account has ordinary workspace permissions. Keep its credential separate from the Silicon operator's credentials.
