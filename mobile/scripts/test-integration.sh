#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${NOTED_TEST_DATABASE_URL:?Select the disposable integration database}"
work=$(mktemp -d)
port=55450
tls_port=55451
app_pid=
proxy_pid=
cleanup() {
  if [[ -n "$proxy_pid" ]]; then kill "$proxy_pid" 2>/dev/null || true; fi
  if [[ -n "$app_pid" ]]; then kill "$app_pid" 2>/dev/null || true; fi
  rm -rf "$work"
}
trap cleanup EXIT

openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 1 -subj '/CN=noted Integration CA' \
  -keyout "$work/ca.key" -out "$work/ca.crt" 2>/dev/null
openssl req -newkey rsa:2048 -nodes -keyout "$work/server.key" -subj '/CN=localhost' -out "$work/server.csr" 2>/dev/null
printf 'subjectAltName=DNS:localhost\nextendedKeyUsage=serverAuth\n' > "$work/extensions"
openssl x509 -req -in "$work/server.csr" -CA "$work/ca.crt" -CAkey "$work/ca.key" -CAcreateserial \
  -out "$work/server.crt" -days 1 -sha256 -extfile "$work/extensions" 2>/dev/null

go build -o "$work/noted" ./cmd/noted
go build -o "$work/proxy" ./mobile/integration/tls-proxy.go
export NOTED_MOBILE_FIXTURE_ORIGIN="https://localhost:$tls_port"
DATABASE_URL="$NOTED_TEST_DATABASE_URL" PUBLIC_URL="$NOTED_MOBILE_FIXTURE_ORIGIN" PORT="$port" ALLOW_REGISTRATION=true \
  "$work/noted" > "$work/noted.log" 2>&1 &
app_pid=$!
"$work/proxy" "$port" "$tls_port" "$work/server.crt" "$work/server.key" > "$work/proxy.log" 2>&1 &
proxy_pid=$!
for attempt in {1..30}; do
  if curl -fsS --cacert "$work/ca.crt" "$NOTED_MOBILE_FIXTURE_ORIGIN/readyz" >/dev/null 2>&1; then
    NODE_EXTRA_CA_CERTS="$work/ca.crt" npm --prefix mobile run test:integration
    exit
  fi
  sleep 1
done
cat "$work/noted.log" "$work/proxy.log" >&2
exit 1
