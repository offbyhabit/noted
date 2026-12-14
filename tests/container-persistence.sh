#!/usr/bin/env bash
set -euo pipefail

image=${1:-noted:local}
name="noted-persistence-$$"
volume="$name-data"
scratch=$(mktemp -d)
cookie="$scratch/session"
cleanup() {
  docker rm -f "$name" >/dev/null 2>&1 || true
  docker volume rm "$volume" >/dev/null 2>&1 || true
  if [[ -f "$cookie" ]]; then unlink "$cookie"; fi
  rmdir "$scratch"
}
trap cleanup EXIT
docker volume create "$volume" >/dev/null
launch() {
  docker run --detach --name "$name" --publish 127.0.0.1::8080 --read-only --cap-drop ALL \
    --security-opt no-new-privileges -v "$volume:/data" -e PUBLIC_URL=http://127.0.0.1 \
    -e ALLOW_REGISTRATION=true "$image" >/dev/null
  base="http://$(docker port "$name" 8080/tcp)"
  for _ in {1..75}; do
    if [[ $(docker inspect --format '{{.State.Health.Status}}' "$name") == healthy ]]; then
      curl --fail --silent --show-error "$base/healthz" >/dev/null
      curl --fail --silent --show-error "$base/readyz" >/dev/null
      return
    fi
    sleep 1
  done
  docker logs "$name"
  return 1
}
launch
test "$(docker inspect --format '{{.Config.User}}' "$name")" = 10001:10001
curl --fail --silent --show-error --cookie-jar "$cookie" --header 'Content-Type: application/json' \
  --header 'X-Noted-Request: 1' \
  --data '{"name":"Persistence Test","email":"verify@example.test","password":"a disposable test password"}' \
  "$base/api/v1/auth/register" >/dev/null
note_id=5c09577f-9591-4f95-a888-9b64bb1e67d2
record=$(curl --fail --silent --show-error --cookie "$cookie" --header 'Content-Type: application/json' \
  --header 'X-Noted-Request: 1' \
  --data '{"device":"63e54050-0fd1-467d-820e-39355e1c0312","mutation":{"id":"890b2084-d8b9-421c-acea-e4d565ee6ab2","kind":"notes","recordId":"5c09577f-9591-4f95-a888-9b64bb1e67d2","base":0,"data":{"title":"Persistence","body":"durable markdown","state":"active"}}}' \
  "$base/api/v1/sync")
[[ "$record" == *'"status":"applied"'* ]]
docker stop "$name" >/dev/null
docker rm "$name" >/dev/null
launch
record=$(curl --fail --silent --show-error --cookie "$cookie" "$base/api/v1/notes/$note_id")
[[ "$record" == *'durable markdown'* ]]
printf '%s\n' 'Container recreation preserved the session and note on the named volume.'
