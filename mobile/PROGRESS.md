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

## M11 · Signed Android verification

- Version 1.0.0, Android version code 1, and app ID `net.offbyhabit.noted`. The Android manifest requires API 24 and targets API 36. The supported ABIs are ARM64, ARMv7, and x86-64.
- The standalone APK installed and launched on an Android 16 x86-64 emulator. The production endpoint and existing account worked from the native app. The workspace synchronized, the test session signed out, and no production note was edited.
- On an isolated Go/PostgreSQL fixture, Android read and edited a technical Markdown note created by the actual web client. The web client reopened the edited note with code and math intact. Android also created a note while offline, reopened it after a process restart, and synchronized on reconnection. A manually triggered Android WorkManager job synchronized another queued note while the app was in the background. The native graph canvas saved a new node.
- The final universal APK is 38,336,815 bytes. The ARM64 APK is 17,361,161 bytes. Five cold starts on the Android 16 emulator took 1,137, 902, 701, 705, and 270 ms by Activity Manager, with a median of 705 ms. Process PSS was 85,780 KiB on the sign-in screen and 119,894 KiB with the production workspace open.
- The iOS Hermes bundle exported successfully. Native Xcode build, signing, physical device checks, and TestFlight distribution remain pending.
- The 14 existing Playwright scenarios passed. Two scenarios passed on a targeted retry after timing out during concurrent native compilation. Go race and vet checks passed against isolated PostgreSQL. The separate server container workflow was blocked by an existing Alpine package pin. Silicon production was left on its current deployment.

## M12 · GitHub publication

- The signed [Android 1.0.0 release](https://github.com/offbyhabit/noted/releases/tag/mobile-v1.0.0-r1) was published from commit [a9d3818487e7f578a45788c9383d44862c838ab2](https://github.com/offbyhabit/noted/commit/a9d3818487e7f578a45788c9383d44862c838ab2). The unpublished original tag was retained after the retry was cut.
- The [universal APK](https://github.com/offbyhabit/noted/releases/download/mobile-v1.0.0-r1/noted-android-v1.0.0.apk) was downloaded over HTTPS and matched the build byte-for-byte. Its SHA-256 is `87c7bbe1daf4a724795926ad95502b55d712038cab5616c02ca73c50e57285ff`.
- GitHub digests matched all eight released assets, including the universal APK, three ABI APKs, AAB, checksum file, release notes, and version metadata. The [tagged workflow](https://github.com/offbyhabit/noted/actions/runs/50555969089) passed the mobile quality and HTTPS integration job and proceeded to its independent signed build.
