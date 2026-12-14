#!/usr/bin/env bash
set -euo pipefail

image=${1:-noted:local}
name="noted-persistence-$$"
volume="$name-data"
network=${NOTED_TEST_NETWORK:-none}
base=http://127.0.0.1:8080
cleanup() {
  docker rm -f "$name" >/dev/null 2>&1 || true
  docker volume rm "$volume" >/dev/null 2>&1 || true
}
trap cleanup EXIT
docker volume create "$volume" >/dev/null
launch() {
  docker run --detach --name "$name" --network "$network" --read-only --cap-drop ALL \
    --security-opt no-new-privileges -v "$volume:/data" -e PUBLIC_URL=http://localhost:8080 \
    -e ALLOW_REGISTRATION=true "$image" >/dev/null
  for _ in {1..75}; do
    if [[ $(docker inspect --format '{{.State.Health.Status}}' "$name") == healthy ]]; then
      docker exec "$name" wget -qO- "$base/healthz" >/dev/null
      docker exec "$name" wget -qO- "$base/readyz" >/dev/null
      return
    fi
    sleep 1
  done
  docker logs "$name"
  return 1
}
launch
test "$(docker exec "$name" id -u)" = 10001
headers=$(docker exec "$name" wget -qSO- --header 'Content-Type: application/json' \
  --header 'X-Noted-Request: 1' \
  --post-data '{"name":"Persistence Test","email":"verify@example.test","password":"a disposable test password"}' \
  "$base/api/v1/auth/register" 2>&1)
cookie=$(sed -n 's/^[[:space:]]*Set-Cookie: \([^;]*\);.*/\1/p' <<< "$headers")
test -n "$cookie"
note_id=5c09577f-9591-4f95-a888-9b64bb1e67d2
record=$(docker exec "$name" wget -qO- --header 'Content-Type: application/json' \
  --header 'X-Noted-Request: 1' --header "Cookie: $cookie" \
  --post-data '{"device":"63e54050-0fd1-467d-820e-39355e1c0312","mutation":{"id":"890b2084-d8b9-421c-acea-e4d565ee6ab2","kind":"notes","recordId":"5c09577f-9591-4f95-a888-9b64bb1e67d2","base":0,"data":{"title":"Persistence","body":"durable markdown","state":"active"}}}' \
  "$base/api/v1/sync")
[[ "$record" == *'"status":"applied"'* ]]
docker stop "$name" >/dev/null
docker rm "$name" >/dev/null
launch
record=$(docker exec "$name" wget -qO- --header "Cookie: $cookie" "$base/api/v1/notes/$note_id")
[[ "$record" == *'durable markdown'* ]]
printf '%s\n' 'Container recreation preserved the session and note on the named volume.'
