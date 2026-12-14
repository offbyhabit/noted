# Milestones

Resume at the first milestone without a verified production deployment. Apply the acceptance criteria in [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) before advancing.

## M0 · Repository audit and automated deployment

**In progress.** The repository started clean at [`4a7f06d`](https://github.com/offbyhabit/noted/commit/4a7f06d3e6b367b24d77542c355ead48d47cebce), the existing [healthy Silicon deployment](https://offbyhabit.net/deployments/5cce58f3-c3a0-4521-9a53-646fe50b9678). The public database readiness endpoint responded successfully. GitHub Actions had no existing workflows.

- Baseline Go tests, race detector, vet, and govulncheck passed. TypeScript, four frontend unit tests, npm audit, the frontend build, and nine Playwright tests passed. Vite reports pre-existing large chunks for Markdown and mind map layout.
- Added candidate test and security gates, digest-pinned container base images, a health-aware container persistence test, and a local operator command for provisioning the isolated release smoke account.
- Reviewed application boundaries in [ARCHITECTURE.md](ARCHITECTURE.md). No schema or API changes for M0.
- Tested the operator command and authenticated smoke workflow against an isolated local application with registration closed. The Go tests, race detector, vet, and govulncheck passed again with the command added.
- The initial Alpine runtime scan flagged high-severity BusyBox and OpenSSL findings. The correction uses the static Go binary in a minimal runtime image. Its built-in health command retains the database readiness check.
- The first successful image scan coincided with a browser test timing failure. The guest received link revocation before the owner received the replacement link. The test now waits for the owner's confirmation and still verifies revocation and the replacement URL.
- Candidate CI, immutable release SHA, production rollout, and post-deployment results are pending.

## Later milestones

M0.1 and M1–M9 are queued in [ROADMAP.md](ROADMAP.md).
