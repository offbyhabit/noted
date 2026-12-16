#!/usr/bin/env bash
set -euo pipefail
workspace="$(cd "$(dirname "$0")/../.." && pwd)"
: "${NOTED_TEST_DATABASE_URL:?Point NOTED_TEST_DATABASE_URL at a disposable PostgreSQL test database}"
temp_dir="$(mktemp -d)"
server_pid=
provider_pid=
cleanup() {
  if [ -n "$server_pid" ]; then kill "$server_pid" 2>/dev/null || true; wait "$server_pid" 2>/dev/null || true; fi
  if [ -n "$provider_pid" ]; then kill "$provider_pid" 2>/dev/null || true; wait "$provider_pid" 2>/dev/null || true; fi
  rm -rf "$temp_dir"
}
trap cleanup EXIT
trap 'exit 0' TERM INT
cd "$workspace"
go build -o "$temp_dir/noted" ./cmd/noted
node frontend/e2e/local-provider.mjs &
provider_pid=$!
provider_key=$(node --input-type=module -e 'import {randomBytes} from "node:crypto"; process.stdout.write(randomBytes(32).toString("base64"))')
PORT=4181 PUBLIC_URL=http://localhost:4181 DATABASE_URL="$NOTED_TEST_DATABASE_URL" ALLOW_REGISTRATION=true \
  LOCAL_AI_ENABLED=true LOCAL_AI_ADMIN_EMAILS="$NOTED_E2E_ADMIN_EMAIL" LOCAL_AI_PROVIDER_ENDPOINTS=http://127.0.0.1:4184 \
  LOCAL_AI_CREDENTIAL_KEY="$provider_key" "$temp_dir/noted" &
server_pid=$!
wait "$server_pid"
