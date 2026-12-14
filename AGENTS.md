# noted

## Implementation plan

- Build the embedded Go server, migrations, account lifecycle, and revision-based synchronization.
- Build the public product page, offline workspace, Markdown editor, maps, and account preferences.
- Verify persistence, account isolation, conflict recovery, responsive layout, and container packaging.

## Conventions

- React and TypeScript live in frontend. Go domain packages live in internal. The HTTP entry point is cmd/noted.
- SQLite is authoritative. Keep SQL parameterized and writes transactional. Every domain query uses the authenticated account ID.
- Store Markdown verbatim. Never execute raw HTML. Keep runtime assets local.
- Synchronization uses server revisions, durable mutation IDs, and account-specific IndexedDB databases. Preserve both versions on conflict.
- Production runs one process with one persistent local SQLite volume. Set PUBLIC_URL to the exact public origin and trust only configured proxy CIDRs.
- Public sharing uses explicit owner actions, opaque links, and a separate read-only surface. Keep share settings and view analytics in SQLite, and keep current viewer presence in the application process.

## Publishing

- After verifying a completed change, commit its files and push to `offbyhabit/noted` on `main` before reporting completion, unless the user asks to keep the work local.
- Keep local databases, credentials, environment files, and browser captures out of commits.
- Silicon automatically builds and deploys verified pushes to `main`. Confirm the exact commit reaches Healthy in Silicon and check `/readyz` at `https://noted.offbyhabit.net/`.
- Use a review branch when the user explicitly asks to review a change before deployment. Otherwise push verified changes to `main` and verify the automatic Silicon rollout before finishing.

## Checks

- Frontend: `npm --prefix frontend ci`, `npm --prefix frontend run check`, `npm --prefix frontend test`, `npm --prefix frontend run build`.
- Backend: `go test ./...`, `go test -race ./...`, `go vet ./...`, `govulncheck ./...`.
- Browser: `npm --prefix frontend run e2e` after building the frontend.
- Run: `PUBLIC_URL=http://localhost:8080 DATA_DIR=./data ALLOW_REGISTRATION=true go run ./cmd/noted`.
