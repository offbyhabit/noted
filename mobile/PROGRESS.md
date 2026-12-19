# Native release progress

## M0 · Existing platform audit

- Working branch `milestone/mobile` starts at `a7d07c21977552f10417695c72391adb552798d8`. It already contains the Expo Router shell and SecureStore session transport. GitHub reports the existing repository is public and its default branch is `main`.
- During the 2026-12-19/20 audit the public web route, readiness check, and authentication configuration returned HTTP 200 at `https://noted.offbyhabit.net`. The anonymous account endpoint returned HTTP 401. Graphs were enabled, registration and email recovery were disabled.
- Reviewed the Go router, session, resources, synchronization, search, sharing, graph, AI and PostgreSQL migration contracts. The revision feed, rollback-safe mutation IDs, account-bound sessions, resources, and event stream cover the mobile requirements without schema changes. The mobile client will stay on the candidate branch and release from a mobile tag, leaving Silicon's main-branch deployment untouched.
- The configured homelab host answered SSH, but the local session could not authenticate as `Biny`. Production configuration and database access were confirmed only at the HTTPS boundary during this audit. No production writes were made.
- GitHub initially allowed public reads only. The owner authorized the GitHub CLI, and the Android release keystore and password were installed as encrypted Actions secrets. Existing Android SDK, JDK, and emulator assets were reused.

## M1–M10 · Implementation and verification

| Milestone | Evidence |
| --- | --- |
| M1 · Foundation | Existing Expo Router and SecureStore session transport retained. Production is the default server. |
| M2 · Design | Floating tab bar, native Apple glass capability detection, neutral fallback surfaces, accessibility settings, and contextual glass controls. |
| M3–M4 · Workspace and Markdown | Native workspace, collections, editor, preview, formatting, table editing, revisions, profile, and session controls. Markdown fixtures cover GFM, math syntax, nested lists, inline and fenced code, and raw HTML suppression. |
| M5 · Sync | Encrypted SQLite, local FTS, persistent outbox, frozen retries, paginated revision feed, account-scoped events, conflict resolution, and opportunistic background execution. SQLite tests cover idempotent retries, queued successors, conflicts, and tombstones. |
| M6–M7 · Advanced workspace | Native Go search, public shares, appearance, graph and mind-map canvases, local conversations, and Context Playground. Inference and retrieval remain server-side. |
| M8 · API integration | HTTPS harness against the existing Go backend and disposable PostgreSQL passed authentication with existing credentials, bidirectional data exchange, idempotency, conflicts, search, sharing, tombstones, and account isolation. No backend source or schema was changed. |
| M9 · Security and tooling | TypeScript, ESLint, Expo dependency checks, eight mobile unit tests, frontend tests and build, and Go tests against isolated PostgreSQL passed. npm audit reported no high or critical production findings. Remaining findings include build-time Expo tooling and unused CSS selector and HTML math-rendering paths in transitive dependencies. |
| M10 · Production | Production root and readiness returned HTTP 200. The unauthenticated account endpoint returned HTTP 401. An authorized production account authenticated, retrieved existing note and notebook records, and revoked the temporary session. Silicon production remains on the existing branch and schema. |

## M11–M12 · Build and publication

The release configuration emits a universal APK, three ABI APKs, a signed App Bundle, SHA-256 checksums, and version metadata. The universal and ABI APKs share a persistent signing certificate and application identifier. Build, emulator, and publication evidence is added after validation.
