# Deploy noted on Silicon

The production hostname is `noted.offbyhabit.net`. Build the image from this directory. In Silicon, choose **Docker image** for a pullable image or **Git + Dockerfile** for a repository connected through the GitHub integration. The included Compose file is for shell deployments.

## Container settings

| Setting | Value |
| --- | --- |
| Build context | Directory containing the Dockerfile |
| Services | One noted instance and one private PostgreSQL service |
| Internal port | 8080/TCP |
| PostgreSQL 18 volume | `/var/lib/postgresql` in the database container |
| Database and default application role | `noted` |
| Runtime account | UID and GID `10001:10001` |
| Restart policy | Unless stopped |
| Liveness | HTTP GET `/healthz` |
| Readiness | `/usr/local/bin/noted ready` checks HTTP GET `/readyz` on loopback, 30 s interval, 5 s timeout, 15 s start period, 3 retries |
| Stop grace period | At least 20 seconds |

Use a named Docker volume for PostgreSQL data. The application container runs as UID 10001 and can use a read-only root filesystem.

The runtime image contains the static noted binary and trust roots. Use `docker logs`, `docker inspect`, `docker exec <container> /usr/local/bin/noted ready`, and host HTTP probes for diagnostics.

| Environment variable | Production value |
| --- | --- |
| `PUBLIC_URL` | `https://noted.offbyhabit.net` |
| `ALLOW_REGISTRATION` | `true` during private account setup, then `false` |
| `TRUSTED_PROXIES` | Comma-separated CIDRs of the exact upstream reverse proxies, or empty |
| `DATABASE_URL` | PostgreSQL URL for the dedicated application role |
| `MIGRATION_DATABASE_URL` | Optional PostgreSQL URL for the role that owns the schema |
| `DB_MAX_OPEN` | Maximum pooled connections, defaults to 12 |
| `DB_MAX_IDLE` | Maximum idle connections, defaults to the smaller of four and `DB_MAX_OPEN` |
| `EMBEDDING_INDEX_MIB` | Estimated vector index memory budget in MiB across up to four resident accounts, defaults to 64 |
| `LOCAL_AI_ENABLED` | Enable optional provider integration, defaults to false |
| `LOCAL_AI_ADMIN_EMAILS` | Comma-separated noted account emails allowed to manage their local providers |
| `LOCAL_AI_PROVIDER_ENDPOINTS` | Comma-separated approved origins. Pin named hosts to addresses with `origin=address\|address` |
| `LOCAL_AI_CREDENTIAL_KEY` | Base64-encoded 32-byte encryption key kept in the deployment secret store |
| `ENABLE_KNOWLEDGE_GRAPHS` | Enable the private graph workspace and synchronization, defaults to true |
| `SEARCH_INDEX_MIB` | Estimated lexical index budget across resident accounts in MiB, defaults to 128 |
| `SEARCH_RESIDENT_ACCOUNTS` | Maximum resident account indexes, defaults to four, which gives each workspace a 32 MiB estimated index budget |
| `PORT` | `8080` |
| `BIND_ADDRESS` | Compose-only host bind address, default `127.0.0.1` |
| `HOST_PORT` | Compose-only published port, default `8080` |

For a fresh Compose installation, create a private `.env`. Choose independent random values for `POSTGRES_ADMIN_PASSWORD` and `NOTED_DB_PASSWORD`. Set `DATABASE_URL` to a URL of the form `postgres://noted:<URL-encoded-password>@postgres:5432/noted?sslmode=disable`, with the application password. Compose uses an internal database network. For a separately managed database, set the application environment and configure TLS with `sslmode=verify-full` for connections across hosts or networks.

```sh
umask 077
cp -n .env.example .env
# Fill the database settings and enable registration temporarily for private setup.
docker compose up -d --build
curl --fail http://127.0.0.1:8080/readyz
```

For a proxy in Docker, connect it to a shared private network and route to the noted service on port 8080. In that configuration the host port mapping can be removed. Route `https://noted.offbyhabit.net` to the service and terminate TLS at the proxy. Preserve the public Host and forward the client IP using an overwritten or correctly appended `X-Forwarded-For` header. Trust the smallest possible proxy network. The application derives cookie security and the allowed request origin from `PUBLIC_URL`.

Disable response buffering and caching for `/api/v1/sync/events` and `/api/v1/shared/<token>/events`. Keep the proxy stream timeout above the 20-second sync heartbeat. The public viewer heartbeat is 12 seconds. Health checks can access port 8080 directly. Arrange DNS and a certificate for the hostname if and when you want public access. After account setup, set `ALLOW_REGISTRATION=false` and recreate the container using the original volume.


Search indexes rebuild from PostgreSQL and require no separate volume or backup. Size the application container for index reconstruction, Go heap overhead, query memory, and other application work as well as the configured estimate. A workspace over its index budget can still open and edit notes. Its search diagnostic reports the limit. Increase `SEARCH_INDEX_MIB` or reduce `SEARCH_RESIDENT_ACCOUNTS` to provide a larger per-workspace budget.

## Public sharing and analytics

The app serves read-only links at `/share/<token>` using `PUBLIC_URL`. Owners choose whether to publish the title, the body, and the last edited date. Opening a share reads the latest synced note. Revoking or regenerating a link makes its old address unavailable. Archiving or trashing a note also revokes its link.

Share settings and aggregate counts are stored in PostgreSQL in `note_shares`. `note_share_visits` holds recent random page-visit IDs and timestamps so stream reconnects do not increment the lifetime count again. Visits older than 30 days are pruned as the share receives new views. Live viewer counts represent connected pages on the current server process. An abrupt disconnect may remain visible until a heartbeat or proxy timeout detects it. Counts reset on restart, then reconnecting viewers reappear. A full PostgreSQL dump includes the sharing tables.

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

The command refuses an existing email. It uses the configured PostgreSQL database and the normal password hashing rules. Production HTTP registration can stay closed. Run the check from a trusted machine with the same protected credential.

```sh
python3 scripts/smoke-release.py https://noted.offbyhabit.net \
  release-smoke@example.test < "$smoke_password_file"
```

The script checks liveness, database readiness, anonymous access denial, authenticated session identity, a synced Markdown fixture, native search and diagnostics, private share state, fixture removal, and session revocation. It identifies its requests as `noted-release-smoke/1.0` and writes only to the smoke account. Deletion retains the ordinary sync metadata so the account's cursors remain valid.

### Compatible rollback

Record the last healthy SHA and the corresponding Silicon deployment before promotion. If the replacement fails readiness or smoke, use Silicon's **Deploy** dialog with the bound GitHub source and the previous full SHA. Verify that deployment reaches **Healthy**, uses the original volume, and passes the smoke script from that revision. Follow with a corrective commit on a candidate branch and promote it through CI. Keep Git history intact.

The M3 rollout uses an additive PostgreSQL migration. Its rollback release accepts both schema versions 1 and 2, continues to serve notes, and returns a retryable response for pending knowledge graph mutations. After version 2 accepts writes, retain the additive tables and use the verified rollback release SHA recorded in [MILESTONES.md](MILESTONES.md).

An application-only rollback requires schema and data compatibility. The release's migration runbook governs recovery across incompatible schema changes. When restoring a backup, keep the current volume intact so writes accepted after the backup can be recovered.

## Deploy the knowledge graph migration

Take a consistent PostgreSQL dump before promoting the first version 2 release. Restore it into an isolated database, run the release's `migrate-schema` command, and check that the verified rollback release can still read it. Migrations create new graph tables and preserve the old tables, note payloads, and synchronization history. The first version 2 startup applies the migration and only reports ready after it succeeds.

The schema-compatible rollback build is [`46897003d59ed18b5af9b2bc1d4c6161b551287e`](https://github.com/offbyhabit/noted/commit/46897003d59ed18b5af9b2bc1d4c6161b551287e). Deploy that exact SHA if the graph release fails after applying version 2. Keep the PostgreSQL volume and migration intact. Graph data remains in PostgreSQL and cached edits resume once graph synchronization is available. Keep the version 2 tables in normal PostgreSQL backups.

## Run PostgreSQL in Silicon

Create a second Docker application for PostgreSQL on the same host and environment. Use the verified image built from `docker/postgres/Dockerfile`, a persistent volume at `/var/lib/postgresql`, and the private environment network. A host-managed database deployment can join the same network without publishing a port. Leave the published host port and public hostname empty. Store the bootstrap password as a Silicon secret. Provision the ordinary `noted` database role and database using `docker/postgres/init-noted.sh` from a private operator session. Give the script its application password through the environment.

Enable the environment network for noted in Silicon. The PostgreSQL destination is `app-<postgres-application-uuid>:5432`. Set `DATABASE_URL` through Silicon's secret settings. Keep the existing HTTPS proxy binding on the noted application. Retain the legacy volume through migration and verification.

The default Compose role owns only the noted database. For an external cluster you can give the application a DML-only role. Set `MIGRATION_DATABASE_URL` to a schema owner with matching search path. Arrange grants for existing tables and defaults for objects created by future migrations. Keep the database URL and password in restricted configuration.

## Migrate an existing SQLite installation

1. Use SQLite's online backup command to snapshot the existing database. Keep the snapshot in private storage apart from the live volume. Run `PRAGMA integrity_check` and `PRAGMA foreign_key_check` against the backup, then restore it to an isolated directory and confirm the restored database opens and passes both checks.
2. Provision an empty PostgreSQL database. From the candidate image run `/usr/local/bin/noted migrate-schema` with its database environment. The PostgreSQL migration tool expects a clean version-one schema and refuses an already populated target.
3. Rehearse the import in an isolated database. The tool opens its SQLite source read-only, compares every inserted row and the table counts, validates deferred foreign keys, and initializes per-account counters from the original sequences and cursors.
4. Before production cutover, stop the SQLite application before creating the final snapshot. Verify the final backup, rerun the dry run, then commit the import into the empty production PostgreSQL database.
5. Promote the verified Git revision and wait for Silicon health. Check the running SHA, readiness, existing-session compatibility, Markdown, synchronization, sharing, and analytics using the dedicated release account.
6. If deployment fails before PostgreSQL accepts application writes, keep the PostgreSQL data and restore the previous application revision with its SQLite volume. After PostgreSQL accepts writes, use PostgreSQL-aware recovery and retain the new writes. Restoring the original SQLite snapshot would discard them.

Build the isolated migration image with `docker build --target migration-tool -t noted-migration:local .`. The Go command equivalent is shown below. Supply the credentials via the environment and use an operator account with access to the backup.

```sh
go run ./cmd/noted migrate-schema
go run ./cmd/noted-migrate-data --source-sqlite /private/backup/notes.db --dry-run
go run ./cmd/noted-migrate-data --source-sqlite /private/backup/notes.db
```

To create a consistent SQLite snapshot from a host with the SQLite CLI installed:

```sh
umask 077
sqlite3 "$legacy_database" -cmd '.timeout 5000' ".backup '$snapshot'"
sqlite3 "$snapshot" 'PRAGMA journal_mode=DELETE; PRAGMA integrity_check; PRAGMA foreign_key_check;'
```

Convert only the detached snapshot to DELETE journal mode so the read-only migration container can open it without WAL side files. Confirm that the integrity result is `ok` and the foreign-key check returns no rows. The importer rejects data PostgreSQL cannot represent, such as literal NUL characters within JSON strings. Keep the SQLite snapshot available for recovery.

## Connect a local inference server

Run Ollama, LM Studio, or an OpenAI-compatible inference server independently. Keep it on a private container network or a reachable LAN address. In a container, loopback refers to the noted container itself. Use the provider's approved private address or Docker DNS name and a pinned address. For example, an independently managed Ollama service on a private network could be approved as `http://ollama:11434=172.20.0.12`. Update the pin if its address changes. Publicly addressed destinations require HTTPS with a trusted certificate.

Set the four `LOCAL_AI_*` variables in Silicon or Compose. Generate a dedicated key and transfer it through the deployment secret store. Keep its backup separate from database dumps.

```sh
umask 077
openssl rand -base64 32 > /private/backup/noted-local-ai-key
```

The admin opens **Settings → Local AI**, selects an approved origin, saves the provider, and tests the connection to discover models. Enter model IDs advertised by that server. For Ollama, configure `OLLAMA_NO_CLOUD=1` and load local models. Use only an inference endpoint you control or explicitly trust to process private content. A proxy on an approved destination must follow the same data handling expectations. [Ollama local-only configuration](https://docs.ollama.com/faq#how-do-i-disable-ollamas-cloud-features).

The adapters use Ollama's native APIs and LM Studio's local model discovery and OpenAI-compatible chat and embedding APIs. Generic compatibility providers advertise model IDs, and their model capabilities remain unknown until the selected operation is exercised. [Ollama chat](https://docs.ollama.com/api/chat), [Ollama embeddings](https://docs.ollama.com/api/embed), [LM Studio model discovery](https://lmstudio.ai/docs/developer/rest/list), [LM Studio chat](https://lmstudio.ai/docs/developer/openai-compat/chat-completions).

Provider definitions and ciphertext live in PostgreSQL. Restore the matching credential key before using restored providers. A missing or different key prevents use of the stored credential. Re-enter the credential after an intentional key change. The application keeps note and graph workflows available without a provider. The schema 3 rollback build [`60729ca28fdc94c08c7838ee27986f56a973f8af`](https://github.com/offbyhabit/noted/commit/60729ca28fdc94c08c7838ee27986f56a973f8af) continues serving the existing workspace while retaining the new provider table. Preserve the migrated database and its key when restoring that application build.

## Enable durable knowledge indexing

In **Settings → Local AI → Knowledge indexing**, select a provider with a configured embedding model, choose chunk and overlap limits, and start indexing. The worker submits note and graph content only to that approved server. Pause indexing to cancel pending work and suspend retrieval. Rebuild creates a fresh generation and queues current sources. Changing the provider endpoint or embedding model starts a new generation automatically. If you replace weights under the same model ID and endpoint, rebuild manually before using that model's vectors.

Schema 4 adds the job, chunk, and vector tables and uses the same PostgreSQL volume and backup process. The compatible rollback release is [`944e494b540695b23506f4e16cda0dc954975b30`](https://github.com/offbyhabit/noted/commit/944e494b540695b23506f4e16cda0dc954975b30). It preserves provider and indexing data. Notes and graph edits continue to queue durable jobs during a rollback when a profile is active. A subsequent indexing release resumes the jobs. No worker runtime or separate storage service is required.

## Local AI conversations and Context Playground

Use **Features → Context Playground** for retrieval and prompt inspection with a workspace session. Select **No model** to inspect context without running chat inference. Embedding queries still use the account's active local embedding profile when applicable. Choose lexical mode to run the query solely against the local Go indexes.

Local AI conversations and model comparison use the same `LOCAL_AI_*` settings, approved origins, and account provider configuration described above. Start with a configured chat model under **Settings → Local AI**, then select it under **Features → Local AI**. Keep reverse proxy buffering disabled for SSE and allow enough read time for retrieval and the configured provider request timeout. Browser cancellation closes the request and propagates to the provider.

Schema 5 adds `ai_conversations` and `ai_messages` to the existing PostgreSQL database. Their contents are private workspace data and are included in database backups and account exports. The application does not need additional data directories or containers. Before updating, restore a PostgreSQL dump to an isolated database and check that the previous compatible image can still run after migration. For M7, the compatible rollback build is [`3e91f481e4b3f7a78e9e712f866cc9494a9d95f2`](https://github.com/offbyhabit/noted/commit/3e91f481e4b3f7a78e9e712f866cc9494a9d95f2). Keep schema 5 in place during a rollback so conversation history is available when the feature returns.

## Enable email-code password recovery

In the noted. application environment in Silicon, set `SMTP_HOST` to the relay hostname and `SMTP_FROM` to the authorized sender address. Choose `SMTP_TLS_MODE=implicit` on port `465` or `SMTP_TLS_MODE=starttls` on port `587`. Set `SMTP_PORT` when the relay uses a different submission port. If authentication is required, set both `SMTP_USERNAME` and the secret `SMTP_PASSWORD`. Enter the output of `openssl rand -base64 32` as the independent secret `PASSWORD_RESET_SECRET`. The application validates the relay certificate before transmitting credentials or mail. [SMTP submission over TLS](https://www.rfc-editor.org/rfc/rfc8314.html).

Redeploy the noted. app with these environment values and visit **Forgot password?** on the sign-in page. Request a code at an address you control to verify your relay. Without the SMTP host and key, the optional recovery feature is disabled and normal sign-in remains available. Invalid SMTP settings disable recovery and produce a configuration warning without credentials or addresses. The same fields are available in Compose via `.env.example`.

The PostgreSQL `password_recoveries` table stores temporary digests and limits. Expired entries are removed automatically. No plaintext codes are stored in PostgreSQL or written to application logs. The existing PostgreSQL volume and backup procedure continue to apply. Clean version 6 can be used by [the compatibility build](https://github.com/offbyhabit/noted/commit/f1590410fc59c20914fb259c3a8a3b00b70092b4). Rotating the recovery key invalidates active codes.

## Deploy scoped Knowledge API access

Schema 7 adds `knowledge_api_tokens` to the same PostgreSQL database. Token management is available to signed-in owners under **Settings → API tokens**. The service adds no ports or services. Keep HTTPS and the standard SSE reverse proxy settings in place. The compatibility image accepts the additive schema and preserves tokens during an application rollback. [Compatibility release](https://github.com/offbyhabit/noted/commit/61804e7493a7b02c5c6c7962b96707bc3b6ffd5c).

## Back up and restore PostgreSQL

Use a protected PostgreSQL service profile or password file for the operator role. Keep dumps off the active database volume. Restore to a separate database to check each recovery procedure before replacing production.

```sh
umask 077
pg_dump --format=custom --dbname=noted --file="$snapshot"
pg_restore --list "$snapshot"
pg_restore --exit-on-error --single-transaction --dbname=noted_restore "$snapshot"
```

Create the isolated restore database and its required roles before restoring. Verify readiness, authentication, notes, and synchronization against the restored database. Only redirect the application after verifying the restore and preserving changes made since the backup. The container-persistence test exercises a PostgreSQL restore using disposable containers and data.

### Scheduled encrypted backups

The repository provides a host-side backup script and a systemd timer. The script uses the PostgreSQL container's matching client tools. It takes a consistent custom-format dump, checks the archive catalog with `pg_restore --list`, encrypts to an OpenPGP public key, and atomically publishes the result. It keeps 30 days by default. The app container needs no Docker access or backup decryption key. [PostgreSQL 18 pg_dump](https://www.postgresql.org/docs/18/app-pgdump.html) · [GnuPG encryption](https://www.gnupg.org/documentation/manuals/gnupg/Operational-GPG-Commands.html).

On the Docker host, install the operator tools and import the recovery public key into a dedicated keyring. Keep the secret key and its passphrase in protected storage with a tested recovery copy.

```sh
sudo install -d -m 0700 /etc/noted/backup-keys
sudo gpg --homedir /etc/noted/backup-keys --import /path/to/noted-backup-public.asc
sudo install -D -m 0755 scripts/backup-postgres.sh /usr/local/libexec/noted/backup-postgres.sh
sudo install -m 0644 ops/systemd/noted-postgres-backup.service /etc/systemd/system/
sudo install -m 0644 ops/systemd/noted-postgres-backup.timer /etc/systemd/system/
```

Create root-readable `/etc/noted/backup.env` with mode `0600`. Use the container name from Silicon or `docker compose ps`, and the full fingerprint of the imported key.

```dotenv
GNUPGHOME=/etc/noted/backup-keys
NOTED_POSTGRES_CONTAINER=noted-postgres
NOTED_DATABASE=noted
NOTED_BACKUP_DIR=/var/backups/noted/encrypted
NOTED_BACKUP_KEEP_DAYS=30
NOTED_BACKUP_RECIPIENT=FULL_OPENPGP_FINGERPRINT
```

Set `NOTED_BACKUP_MIRROR` to a dedicated, access-controlled external filesystem mounted before the job runs to maintain a second scheduled copy. The script checks that the mirror is mounted and reports a failed run if copying fails, while keeping the local encrypted archive. Otherwise transfer encrypted archives to separate storage and verify the copies there. The host timer runs around 03:30 local time and catches up after downtime. The same script can run from a privileged host scheduler that supplies these environment variables. [systemd timer behavior](https://www.freedesktop.org/software/systemd/man/latest/systemd.timer.html).

```sh
sudo systemctl daemon-reload
sudo systemctl start noted-postgres-backup.service
sudo systemctl enable --now noted-postgres-backup.timer
systemctl list-timers noted-postgres-backup.timer
sudo journalctl -u noted-postgres-backup.service -n 20
```

### Restoration drill

Decrypt to a protected temporary file on a recovery machine. Check decryption succeeds before starting the database restore. Restore into a newly created, isolated database with the expected PostgreSQL major version and roles. Recreate runtime grants separately when you omit source ownership and privileges. The following commands assume a protected PostgreSQL service or password file.

```sh
umask 077
plain=$(mktemp)
trap 'rm -f -- "$plain"' EXIT
gpg --output - --decrypt "$encrypted_snapshot" > "$plain" &&
  pg_restore --list "$plain" &&
  pg_restore --exit-on-error --single-transaction --no-owner --no-acl --dbname=noted_restore "$plain"
```

Start an isolated instance against the restored database. Check the migration version, sign in as the smoke user, and verify note revisions, note sync, search reconstruction, and public link and analytics behavior. Search maps and presence are process state. Persisted embeddings are loaded from the restored database under their existing model and index version. Back up the original `LOCAL_AI_CREDENTIAL_KEY` separately, since the restored encrypted credentials require the same key. Keep SMTP credentials, `PASSWORD_RESET_SECRET`, and database credentials in the operator's secret store. Do not deliver real email from a rehearsal instance. Preserve writes made after the snapshot before redirecting production traffic. [PostgreSQL 18 pg_restore](https://www.postgresql.org/docs/18/app-pgrestore.html).
