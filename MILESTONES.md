# Milestones

Resume at the first milestone without a verified production deployment. Apply the acceptance criteria in [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) before advancing.

## M0 · Repository audit and automated deployment

**Deployed and verified.** The repository started clean at [`4a7f06d`](https://github.com/offbyhabit/noted/commit/4a7f06d3e6b367b24d77542c355ead48d47cebce), the existing [healthy Silicon deployment](https://offbyhabit.net/deployments/5cce58f3-c3a0-4521-9a53-646fe50b9678). Before M0, GitHub Actions had no workflows.

- Baseline Go tests, race detector, vet, and govulncheck passed. TypeScript, four frontend unit tests, npm audit, the frontend build, and nine Playwright tests passed. Vite reports pre-existing large chunks for Markdown and mind map layout.
- Added candidate test and security gates, digest-pinned container base images, a health-aware container persistence test, and a local operator command for provisioning the isolated release smoke account.
- Reviewed application boundaries in [ARCHITECTURE.md](ARCHITECTURE.md). No schema or API changes for M0.
- Tested the operator command and authenticated smoke workflow against an isolated local application with registration closed. The Go tests, race detector, vet, and govulncheck passed again with the command added.
- The initial Alpine runtime scan flagged high-severity BusyBox and OpenSSL findings. The correction uses the static Go binary in a minimal runtime image. Its built-in health command retains the database readiness check.
- The first successful image scan coincided with a browser test timing failure. The guest received link revocation before the owner received the replacement link. The test now waits for the owner's confirmation and still verifies revocation and the replacement URL.
- The final application release [`3f25aa9631572cfc7bda5cabd314b3c7dd76a4bf`](https://github.com/offbyhabit/noted/commit/3f25aa9631572cfc7bda5cabd314b3c7dd76a4bf) passed [GitHub Actions](https://github.com/offbyhabit/noted/actions/runs/49406475904), including nine Playwright scenarios, secret scanning, Docker Compose validation, the container persistence check, and the high and critical image scan. The AMD64 image ran in tests. The ARM64 image built successfully.
- A fresh production SQLite backup passed integrity and foreign-key checks after an isolated restore. An isolated rollback rehearsal preserved a session and note when replacing the new runtime image with the previous production image.
- The `main` push triggered the [Silicon deployment](https://offbyhabit.net/deployments/03c21a65-0117-4949-bb9e-32865d9d4ca0), which reached Healthy. The running container reported the exact verified SHA. The public landing page and readiness probe passed.
- The public proxy accepted the authenticated release smoke after the client identified itself explicitly. Production registration stayed closed. The dedicated account signed in, wrote and read a Markdown fixture through sync, confirmed the note was private, removed it, and signed out.
- Candidate promotion is an operator step that checks GitHub Actions before pushing to `main`. Silicon performs the rollout automatically.
- The smoke-client and evidence follow-up [`15f7ddf`](https://github.com/offbyhabit/noted/commit/15f7ddfb94b31ae5f1bb469d8636205c55f916b2) passed [CI](https://github.com/offbyhabit/noted/actions/runs/49407620709), reached [Healthy in Silicon](https://offbyhabit.net/deployments/e453bd5b-6b8d-46b6-9ef2-12216a06042f), and passed the authenticated smoke again.

## M0.1 · Markdown editor and rendering

**Deployed and verified.** Browser inspection reproduced raw table syntax and task markers in Live, missing Dockerfile colors in Read, and absent code actions. CodeMirror had used its base CommonMark parser. The original shared highlighter loaded a limited grammar set, and the editor never projected tables as semantic blocks.

- The shared, sanitized renderer serves Live components, readings, split previews, and public shares. Shiki loads local grammars on demand. Code block copy and line-number controls preserve indentation. GFM tables use semantic elements and scroll when wide.
- CodeMirror maintains Markdown as source across every mode. Live uses syntax tree widgets, Split has optional linked scrolling, and Read preserves the editable session's history. Table controls modify the underlying Markdown in an undoable transaction. Nested tables remain readable and editable in Source and Split.
- The browser fixtures cover 18 grammars, GFM alignment and escapes, spreadsheet paste, table undo and redo, persistence, toolbar operations, editable tasks, public rendering, and blocked script links. Existing synchronization and account tests continue to run.
- Inspected desktop dark and 390px light previews at native viewport size and verified linked scrolling. The initial Markdown JS artifact decreased from 1,227 kB to about 1,082 kB before gzip. Several grammars and diagram engines remain large lazy chunks.
- In one local Chromium comparison on a Core i5-9400F, input plus two animation frames on a 126,290-byte Split-mode note fell from 247 ms median and 311 ms p95 to 25 ms median and 34 ms p95 across 20 insertions. The preview waits briefly for a pause before reparsing, and every insertion was verified in the saved Markdown.
- Live renders top-level tables and fences away from the cursor. It keeps the Markdown source available for deeply nested or oversized blocks. Code above the syntax highlighting budget remains copyable as plain text.
- Release [`e11ca7884f6712a38a1cc6f6c494df8f007a367b`](https://github.com/offbyhabit/noted/commit/e11ca7884f6712a38a1cc6f6c494df8f007a367b) passed [GitHub Actions](https://github.com/offbyhabit/noted/actions/runs/49412713179), including all 12 browser tests, six frontend unit tests, Go race and vulnerability checks, secret scanning, and container persistence and vulnerability checks.
- The push to `main` triggered the [healthy Silicon deployment](https://offbyhabit.net/deployments/3109ff22-74c9-47b2-bef5-42104d830656). The running container reported the verified SHA. The dedicated account passed the standard authenticated check. Production Playwright verified the rendered table, highlighted Go, task sync, a read-only public share, and fixture cleanup with link revocation.

## M1 · PostgreSQL persistence

**Deployed and verified.** The application uses pgx and GORM against PostgreSQL. Versioned migrations define relational ownership, JSONB payloads, and an indexed temporary search implementation. Account locks and counters serialize change sequence assignment through commit.

- Go tests, race detection, vet, govulncheck, six frontend unit tests, and 12 browser scenarios passed against isolated PostgreSQL.
- Importer integration tests verified rollback on a bad source row, active session compatibility, original Markdown, public links, analytics, idempotency, and resuming from an existing client cursor. The concurrency test covered an independent account, a rolled-back change, and consecutive committed sequences.
- A production SQLite backup passed integrity and foreign-key checks and restored into an isolated directory. Its detached copy then passed the dry run and a committed import into an isolated PostgreSQL database.
- The stock PostgreSQL images flagged high or critical findings. The release uses the Alpine-based image with the pinned Alpine `su-exec` package. The application, database, and migration tool images passed their high and critical scans.
- The release [`9b5a63e5b481e5a027feb0e7c1ced24dd0bc2972`](https://github.com/offbyhabit/noted/commit/9b5a63e5b481e5a027feb0e7c1ced24dd0bc2972) passed [GitHub Actions](https://github.com/offbyhabit/noted/actions/runs/49628261534). The production SQLite app was stopped through Silicon before the final verified snapshot, dry run, and transactional import. The original SQLite volume and final snapshot are retained.
- The [automatic Silicon deployment](https://offbyhabit.net/deployments/857cdb6d-515d-4649-a569-6374e0e29f7c) reached Healthy. The production container reported the exact SHA and an active connection using the ordinary noted role. The PostgreSQL service uses a persistent Docker volume and the Silicon environment network.
- A production PostgreSQL dump restored into an isolated database. Post-deployment checks verified authentication, readiness, indexed search, Markdown, sync, sharing analytics, fixture cleanup, and share revocation.

## Later milestones

M2–M9 are queued in [ROADMAP.md](ROADMAP.md).
