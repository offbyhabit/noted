# Changelog

## M0 · Release verification

- Added Go, frontend, browser, container persistence, and security gates for release candidates.
- Pinned multi-architecture base image digests so CI and Silicon use the same base images.
- Removed runtime OS packages and moved the Docker health probe into the noted binary after the image scanner flagged vulnerabilities in the Alpine runtime.
- Added operator-only account provisioning and an authenticated release smoke check using a dedicated account.
- Documented exact-commit promotion, production verification, and compatible rollback.
