# noted

## Milestones

- The master specification is in [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md). Resume from the first incomplete milestone in [MILESTONES.md](MILESTONES.md).
- Complete each milestone's tests, CI, Silicon deployment, and production smoke before starting the next.

## Conventions

- React and TypeScript live in frontend. Go domain packages live in internal. The HTTP entry point is cmd/noted.
- SQLite is authoritative. Keep SQL parameterized and writes transactional. Every domain query uses the authenticated account ID.
- Store Markdown verbatim. Never execute raw HTML. Keep runtime assets local.
- Synchronization uses server revisions, durable mutation IDs, and account-specific IndexedDB databases. Preserve both versions on conflict.
- Production runs one process with one persistent local SQLite volume. Set PUBLIC_URL to the exact public origin and trust only configured proxy CIDRs.
- Public sharing uses explicit owner actions, opaque links, and a separate read-only surface. Keep share settings and view analytics in SQLite, and keep current viewer presence in the application process.

## Publishing

- Push milestone commits to a candidate branch in `offbyhabit/noted`. Require `bash scripts/verify-candidate.sh <full-sha>` to pass before fast-forwarding `main` to the exact tested commit.
- Keep local databases, credentials, environment files, and browser captures out of commits.
- Silicon automatically builds and deploys pushes to `main`. Confirm the exact commit reaches Healthy and execute the authenticated release smoke test from [DEPLOYMENT.md](DEPLOYMENT.md).

## Checks

- Frontend: `npm --prefix frontend ci`, `npm --prefix frontend run check`, `npm --prefix frontend test`, `npm --prefix frontend run build`.
- Backend: `go test ./...`, `go test -race ./...`, `go vet ./...`, `govulncheck ./...`.
- Browser: `npm --prefix frontend run e2e` after building the frontend.
- Infrastructure: `docker compose config --quiet`, `docker build -t noted:local .`, and `bash tests/container-persistence.sh noted:local`. The candidate workflow runs secret, dependency, and image scans.
- Run: `PUBLIC_URL=http://localhost:8080 DATA_DIR=./data ALLOW_REGISTRATION=true go run ./cmd/noted`.
