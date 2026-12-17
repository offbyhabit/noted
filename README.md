# noted.

noted is a self-hosted notebook for Markdown, linked notes, and interactive mind maps. Run the application with a private PostgreSQL database. Every account has a separate workspace.

## Run locally

Install a patched Go 1.26 or later and Node.js 24 or later. Set `DATABASE_URL` for a local PostgreSQL database owned by a dedicated application role. The app applies its versioned SQL migrations at startup.

```sh
npm --prefix frontend ci
npm --prefix frontend run build
PUBLIC_URL=http://localhost:8080 ALLOW_REGISTRATION=true go run ./cmd/noted
```

Open <http://localhost:8080>. Create an account, then create a note or import one or more Markdown files from the notes pane. Use Ctrl/Cmd+K to search and run commands. Settings → Search shows how the server index is performing for your workspace. Ctrl/Cmd+Alt+N starts a new note. To use the Vite development server, run `npm --prefix frontend run dev` and set the Go process's `PUBLIC_URL` to `http://localhost:5173`.

## Workspace

- Drag notes into notebooks. Drag notebooks onto each other to nest them, or onto All notes to move them back to the top level.
- Switch between Live, Source, Split, and Read. Live shows formatted blocks and reveals Markdown where you edit. Split can link scrolling. Use `[[Note Title]]` for wiki links. Notes show backlinks to matching titles.
- Use the formatting toolbar to insert language-labeled code and Markdown tables. With the cursor in a table, use the table tool to edit cells, change alignment, add or remove rows and columns, or paste spreadsheet cells.
- A note's menu includes duplication, Markdown export, history, archive, restore, and trash. Open Trash to restore or permanently delete a note.
- Select a mind-map node to edit its label, change its color, or link a note. Drag between handles to connect nodes. Add a node while one is selected to create a child. Select a node or edge and press Delete to remove it.
- Open Appearance settings to customize the workspace. Account settings manage sessions, profile, password, and exports.

## Synchronization

An open, authenticated workspace continues to edit while offline. Changes commit to the browser's account-specific IndexedDB cache before they are sent to the server. A fresh page load requires an online session check. On reconnect, the browser pushes its pending mutations and incrementally pulls records by server sequence. SSE signals when a new pull is needed. Retries reuse mutation IDs and use exponential backoff.

The server compares revision numbers. When both devices edit the same record, the sync indicator opens a comparison and lets you keep the server version, apply the local version, or save a separate copy where supported. Concurrent Markdown changes require an explicit decision. If a linked item was deleted elsewhere, edit the local change to remove the missing association and retry. Export the local cache if you need to keep a manual copy.

## Tests

Set `NOTED_TEST_DATABASE_URL` to a disposable PostgreSQL database whose role can create schemas. Go integration tests create isolated schemas and skip when the variable is absent. The browser suite uses the disposable database and requires the variable.

```sh
go test ./...
go test -race ./...
go vet ./...
go install golang.org/x/vuln/cmd/govulncheck@latest
"$(go env GOPATH)/bin/govulncheck" ./...
npm --prefix frontend run check
npm --prefix frontend test
npm --prefix frontend run build
cd frontend
npx playwright install chromium
npm run e2e
```

The REST OpenAPI definition is served at `/api/v1/openapi.yaml`. See [Knowledge API](KNOWLEDGE_API.md) for scoped-token integrations, [deployment](DEPLOYMENT.md) for Silicon WebUI, reverse proxy, and backup instructions, and [security](SECURITY.md) for the storage and account model.

With a local Docker image built, run `bash tests/container-persistence.sh noted:local` to verify that a session and note survive container replacement using a disposable PostgreSQL volume. The same test also restores a PostgreSQL dump and verifies that the restored session and note still work.

## Limits

- Deploy one application process with a PostgreSQL database. Browser accounts are independent, with individual workspaces and no shared notebooks.
- Search indexes active notes. Archive and Trash remain accessible through their own views.
- Transient draft state and pending edits are local to a browser profile. Access to a fresh offline tab requires reconnecting to validate the session. Browser storage deletion clears pending changes.
- Account export is JSON. Markdown export retains the original text. Mind maps export JSON and PNG.
