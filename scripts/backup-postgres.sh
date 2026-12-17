#!/usr/bin/env bash
set -euo pipefail
umask 077

: "${NOTED_BACKUP_RECIPIENT:?Set the full fingerprint of the backup encryption key}"
if [[ ! $NOTED_BACKUP_RECIPIENT =~ ^[[:xdigit:]]{40}$ ]]; then
  printf 'A full OpenPGP fingerprint is required.\n' >&2
  exit 2
fi

container=${NOTED_POSTGRES_CONTAINER:-noted-postgres}
database=${NOTED_DATABASE:-noted}
directory=${NOTED_BACKUP_DIR:-/var/backups/noted/encrypted}
keep_days=${NOTED_BACKUP_KEEP_DAYS:-30}
mirror=${NOTED_BACKUP_MIRROR:-}
if [[ ! $keep_days =~ ^[1-9][0-9]{0,2}$ ]]; then
  printf 'Retention must be between 1 and 999 days.\n' >&2
  exit 2
fi
install -d -m 0700 -- "$directory"
exec 9>"$directory/.lock"
flock -x 9

scratch=$(mktemp -d "$directory/.snapshot.XXXXXXXX")
trap 'rm -f -- "$scratch/dump" "$scratch/encrypted"; rmdir -- "$scratch"' EXIT
docker exec -u postgres "$container" pg_dump --format=custom --no-password --dbname="$database" > "$scratch/dump"
docker exec -i -u postgres "$container" pg_restore --list < "$scratch/dump" > /dev/null
gpg --batch --trust-model always --recipient "$NOTED_BACKUP_RECIPIENT" \
  --output "$scratch/encrypted" --encrypt "$scratch/dump"
name="noted-$(date -u +%Y%m%dT%H%M%S)-${scratch##*.}.dump.gpg"
mv -- "$scratch/encrypted" "$directory/$name"

if [[ -n $mirror ]]; then
  # Refuse to write onto the host filesystem under a disconnected mount.
  mountpoint -q -- "$mirror"
  mirror_file=$(mktemp "$mirror/.noted.XXXXXXXX")
  if ! cp -- "$directory/$name" "$mirror_file" || ! mv -- "$mirror_file" "$mirror/$name"; then
    rm -f -- "$mirror_file"
    exit 1
  fi
  find "$mirror" -maxdepth 1 -type f -name 'noted-*.dump.gpg' -mtime "+$keep_days" -delete
fi

find "$directory" -maxdepth 1 -type f -name 'noted-*.dump.gpg' -mtime "+$keep_days" -delete
printf 'Encrypted backup verified and saved as %s\n' "$name"
