#!/usr/bin/env bash
set -euo pipefail
workspace="$(cd "$(dirname "$0")/../.." && pwd)"
: "${NOTED_TEST_DATABASE_URL:?Point NOTED_TEST_DATABASE_URL at a disposable PostgreSQL test database}"
temp_dir="$(mktemp -d)"
server_pid=
provider_pid=
relay_pid=
cleanup() {
  if [ -n "$server_pid" ]; then kill "$server_pid" 2>/dev/null || true; wait "$server_pid" 2>/dev/null || true; fi
  if [ -n "$provider_pid" ]; then kill "$provider_pid" 2>/dev/null || true; wait "$provider_pid" 2>/dev/null || true; fi
  if [ -n "$relay_pid" ]; then kill "$relay_pid" 2>/dev/null || true; wait "$relay_pid" 2>/dev/null || true; fi
  rm -rf "$temp_dir"
}
trap cleanup EXIT
trap 'exit 0' TERM INT
cd "$workspace"
go build -o "$temp_dir/noted" ./cmd/noted
node frontend/e2e/local-provider.mjs &
provider_pid=$!
provider_key=$(node --input-type=module -e 'import {randomBytes} from "node:crypto"; process.stdout.write(randomBytes(32).toString("base64"))')
openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 1 -subj /CN=localhost -addext subjectAltName=IP:127.0.0.1 \
  -keyout "$temp_dir/smtp-key.pem" -out "$temp_dir/smtp-cert.pem" >/dev/null 2>&1
NOTED_E2E_RELAY_KEY="$temp_dir/smtp-key.pem" NOTED_E2E_RELAY_CERT="$temp_dir/smtp-cert.pem" node frontend/e2e/recovery-relay.mjs &
relay_pid=$!
reset_key=$(openssl rand -base64 32)
PORT=4181 PUBLIC_URL=http://localhost:4181 DATABASE_URL="$NOTED_TEST_DATABASE_URL" ALLOW_REGISTRATION=true \
  LOCAL_AI_ENABLED=true LOCAL_AI_ADMIN_EMAILS="$NOTED_E2E_ADMIN_EMAIL" LOCAL_AI_PROVIDER_ENDPOINTS=http://127.0.0.1:4184 \
  SMTP_HOST=127.0.0.1 SMTP_PORT=4185 SMTP_FROM=sender@noted.test SMTP_TLS_MODE=implicit \
  PASSWORD_RESET_SECRET="$reset_key" SSL_CERT_FILE="$temp_dir/smtp-cert.pem" \
  LOCAL_AI_CREDENTIAL_KEY="$provider_key" "$temp_dir/noted" &
server_pid=$!
wait "$server_pid"
