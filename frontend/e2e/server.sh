#!/usr/bin/env bash
set -euo pipefail
workspace="$(cd "$(dirname "$0")/../.." && pwd)"
: "${NOTED_TEST_DATABASE_URL:?Point NOTED_TEST_DATABASE_URL at a disposable PostgreSQL test database}"
temp_dir="$(mktemp -d)"
server_pid=
cleanup() {
  if [ -n "$server_pid" ]; then kill "$server_pid" 2>/dev/null || true; wait "$server_pid" 2>/dev/null || true; fi
  rm -rf "$temp_dir"
}
trap cleanup EXIT
trap 'exit 0' TERM INT
cd "$workspace"
go build -o "$temp_dir/noted" ./cmd/noted
PORT=4181 PUBLIC_URL=http://localhost:4181 DATABASE_URL="$NOTED_TEST_DATABASE_URL" ALLOW_REGISTRATION=true "$temp_dir/noted" &
server_pid=$!
wait "$server_pid"
