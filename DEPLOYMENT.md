# Deploy noted on Silicon

The production hostname is `noted.offbyhabit.net`. Build the image from this directory. In Silicon, choose **Docker image** for a pullable image or **Git + Dockerfile** for a repository connected through the GitHub integration. The included Compose file is for shell deployments.

## Container settings

| Setting | Value |
| --- | --- |
| Build context | Directory containing the Dockerfile |
| Service | One instance of the noted image |
| Internal port | 8080/TCP |
| Persistent writable volume | `/data` |
| Database | `/data/notes.db` |
| Runtime account | UID and GID `10001:10001` |
| Restart policy | Unless stopped |
| Liveness | HTTP GET `/healthz` |
| Readiness | `/usr/local/bin/noted ready` checks HTTP GET `/readyz` on loopback, 30 s interval, 5 s timeout, 15 s start period, 3 retries |
| Stop grace period | At least 20 seconds |

Use a named Docker volume or a dedicated directory on a local filesystem. For a bind mount, create the directory with mode `0700` and ownership `10001:10001` first. Leave the container root filesystem read-only where the panel supports it.

The runtime image contains the static noted binary and trust roots. Use `docker logs`, `docker inspect`, `docker exec <container> /usr/local/bin/noted ready`, and host HTTP probes for diagnostics.

| Environment variable | Production value |
| --- | --- |
| `PUBLIC_URL` | `https://noted.offbyhabit.net` |
| `ALLOW_REGISTRATION` | `true` during private account setup, then `false` |
| `TRUSTED_PROXIES` | Comma-separated CIDRs of the exact upstream reverse proxies, or empty |
| `DATA_DIR` | `/data` |
| `PORT` | `8080` |
| `BIND_ADDRESS` | Compose-only host bind address, default `127.0.0.1` |
| `HOST_PORT` | Compose-only published port, default `8080` |

For a host-based proxy using the included Compose file:

```sh
cp .env.example .env
# Set ALLOW_REGISTRATION=true while initial accounts are being created privately.
docker compose up -d --build
curl --fail http://127.0.0.1:8080/readyz
```

For a proxy in Docker, connect it to a shared private network and route to the noted service on port 8080. In that configuration the host port mapping can be removed. Route `https://noted.offbyhabit.net` to the service and terminate TLS at the proxy. Preserve the public Host and forward the client IP using an overwritten or correctly appended `X-Forwarded-For` header. Trust the smallest possible proxy network. The application derives cookie security and the allowed request origin from `PUBLIC_URL`.

Disable response buffering and caching for `/api/v1/sync/events` and `/api/v1/shared/<token>/events`. Keep the proxy stream timeout above the 20-second sync heartbeat. The public viewer heartbeat is 12 seconds. Health checks can access port 8080 directly. Arrange DNS and a certificate for the hostname if and when you want public access. After account setup, set `ALLOW_REGISTRATION=false` and recreate the container using the original volume.

## Public sharing and analytics

The app serves read-only links at `/share/<token>` using `PUBLIC_URL`. Owners choose whether to publish the title, the body, and the last edited date. Opening a share reads the latest synced note. Revoking or regenerating a link makes its old address unavailable. Archiving or trashing a note also revokes its link.

Share settings and aggregate counts are stored in `note_shares` in `/data/notes.db`. `note_share_visits` holds recent random page-visit IDs and timestamps so stream reconnects do not increment the lifetime count again. Visits older than 30 days are pruned as the share receives new views. Live viewer counts represent connected pages on the current server process. An abrupt disconnect may remain visible until a heartbeat or proxy timeout detects it. Counts reset on restart, then reconnecting viewers reappear. SQLite's normal backup procedure includes the sharing tables.

Treat share URLs as bearer links. Avoid retaining those paths in proxy access logs, and bypass caching on `/share/` and `/api/v1/shared/`. A database restore can reactivate links that were valid at the time of backup. Review or revoke restored links before reopening public access.

## Build for AMD64 and ARM64

For a host-local image use `docker compose build`. For a multi-architecture registry image, use your own registry and an immutable release tag.

```sh
docker buildx build --platform linux/amd64,linux/arm64 \
  -t registry.example.net/homelab/noted:1.0.0 --push .
```

## Release through Silicon

The production application is connected to `offbyhabit/noted` on `main` with **Deploy verified pushes** enabled. Silicon authenticates the GitHub webhook, queues the full commit SHA, builds the root Dockerfile, and labels the managed image with that revision. The deployment queue orders releases for this application. Keep the GitHub App configuration and deployment secrets in Silicon.

1. Commit and push the milestone to a candidate branch in the repository. The **Quality gates** workflow tests the app, runs the race detector and scanners, and builds and tests an image tagged with the full candidate SHA.
2. Run `bash scripts/verify-candidate.sh <full-sha>`. Check that the candidate is based on the current deployment branch. Before a schema-changing release, follow its documented backup and cutover procedure.
3. Fast-forward `main` to the tested SHA using the repository's authorized Git credentials. The push triggers Silicon automatically. A new merge or squash commit needs its own gates.
4. In **Deployments**, verify that the `github_push` deployment records the exact SHA and reaches **Healthy**. Confirm the running container uses that revision. Run the readiness and authenticated checks below.
5. Record the SHA, CI run, Silicon deployment, and smoke result in `MILESTONES.md`. If a deployment fails, keep its saved transition history and inspect the bounded runtime logs. Review logs before sharing them.

### Authenticated release check

Provision an ordinary account once with a random password from your deployment secret store. Use an account reserved for release verification. On the Docker host, set `container` to this release's running noted container, and point `smoke_password_file` to a protected input file readable by your operator account.

```sh
docker exec -i "$container" /usr/local/bin/noted create-user \
  --email release-smoke@example.test --name 'Release smoke' < "$smoke_password_file"
```

The command refuses an existing email. It uses the local database and the normal password hashing rules. Production HTTP registration can stay closed. Run the check from a trusted machine with the same protected credential.

```sh
python3 scripts/smoke-release.py https://noted.offbyhabit.net \
  release-smoke@example.test < "$smoke_password_file"
```

The script checks liveness, database readiness, anonymous access denial, authenticated session identity, a synced Markdown fixture, private share state, fixture removal, and session revocation. It identifies its requests as `noted-release-smoke/1.0` and writes only to the smoke account. Deletion retains the ordinary sync metadata so the account's cursors remain valid.

### Compatible rollback

Record the last healthy SHA and the corresponding Silicon deployment before promotion. If the replacement fails readiness or smoke, use Silicon's **Deploy** dialog with the bound GitHub source and the previous full SHA. Verify that deployment reaches **Healthy**, uses the original volume, and passes the same smoke check. Follow with a corrective commit on a candidate branch and promote it through CI. Keep Git history intact.

An application-only rollback requires schema and data compatibility. The release's migration runbook governs recovery across incompatible schema changes. When restoring a backup, keep the current volume intact so writes accepted after the backup can be recovered.

## Back up SQLite

Run these commands on the host with SQLite 3.42 or later installed. Set `data_dir` to the actual local volume mountpoint or bind directory and keep backups off the application volume. Use an account with filesystem access. SQLite's `.backup` API can read a live WAL database safely.

```sh
data_dir=/path/to/noted-data
backup_dir=/path/to/noted-backups
umask 077
mkdir -p "$backup_dir"
snapshot="$backup_dir/noted-$(date +%Y%m%d-%H%M%S).db"
sqlite3 "$data_dir/notes.db" -cmd '.timeout 5000' ".backup '$snapshot'"
sqlite3 "$snapshot" 'PRAGMA integrity_check;'
```

Confirm that the result is `ok` and protect the backup as private data.

## Restore

Pause access, then stop the service. Export pending browser changes first. Keep the old volume as a fallback and restore to a new dedicated directory or volume. Run `sqlite3 /path/to/empty-volume/notes.db ".restore '/path/to/backup.db'"` and verify with `PRAGMA integrity_check;`. Set ownership to UID/GID 10001, use directory mode 0700 and file mode 0600, point the service at the restored volume, and start it. On any browser that previously synced against a newer database, clear this site's browser storage before signing in again. Keep exports for any manual recovery needed. A backup may also restore valid sessions or accounts that were later revoked, so keep the service private until you revoke those sessions or accounts again.

## Update

Back up the database before each update. Build or pull the new image, then recreate the service against its original volume. The app applies its numbered SQL migrations during startup. Check `/readyz`, sign in, and open an existing note. For a rollback across a schema migration, stop the service and restore the pre-update backup into a separate volume before starting the old image. Keep the Compose project and volume names consistent across upgrades.
