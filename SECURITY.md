# Security model

noted uses native accounts with Argon2id and a unique random salt per password. Sessions use opaque random 256-bit tokens. SQLite stores their SHA-256 digests. Production cookies use the `__Host-` prefix with `HttpOnly`, `Secure`, and `SameSite=Lax`. Sessions have a 30-day absolute lifetime. Login replaces the presented session. Password changes revoke existing sessions and issue a fresh one.

Every protected API operation derives the owner from the validated server session. State-changing browser requests require a custom same-origin header, validate the Origin when present, and reject cross-site Fetch Metadata. The API does not grant cross-origin access. Login, registration, password changes, and deletion are rate limited. Forwarded IP headers affect rate limiting only when the immediate peer falls inside `TRUSTED_PROXIES`.

Notes, graphs, and preferences are readable by the application server and anyone who can access the SQLite volume or backup. The application does not provide end-to-end encryption or built-in disk encryption. Protect the host, volume, and backups, and use HTTPS. Ordinary logs include operational metadata without request bodies, account credentials, or private note content.

Raw Markdown HTML is disabled. The renderer sanitizes the Markdown tree, validates link and image schemes, uses KaTeX with trust disabled, and sanitizes Mermaid's generated SVG. Remote HTTPS images require a click before the browser loads them. A same-origin Content Security Policy restricts scripts and network connections. Fonts, scripts, and styles are bundled locally. There is no telemetry.

Each account has its own IndexedDB database. An authenticated session check selects the database on entry. Requests from an open workspace carry the expected account ID so an old tab cannot write changes into a newly signed-in account. Pending local changes remain available after signing back into the same account on the same browser. Anyone who can inspect the local browser profile directly can access its cached data. For an untrusted or shared OS profile, use a separate browser profile. Export pending changes before clearing browser data.

Permanent record deletion purges its current payload and replaces historical sync payloads with deletion metadata. Old backups and already-exported copies remain separate. The sync sequence, tombstones, and mutation receipts are retained so offline devices can safely catch up. Monitor disk usage on long-running installations.
