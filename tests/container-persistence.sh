#!/usr/bin/env bash
set -euo pipefail

image=${1:-noted:local}
name="noted-persistence-$$"
volume="$name-data"
database="$name-db"
network="$name-net"
postgres_image=${2:-noted-postgres:18.7}
init_script="$(cd "$(dirname "$0")/.." && pwd)/docker/postgres/init-noted.sh"
postgres_password="$(openssl rand -hex 24)"
noted_password="$(openssl rand -hex 24)"
scratch=$(mktemp -d)
cookie="$scratch/session"
cleanup() {
  docker rm -f "$name" >/dev/null 2>&1 || true
  docker rm -f "$database" >/dev/null 2>&1 || true
  docker volume rm "$volume" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null 2>&1 || true
  if [[ -f "$cookie" ]]; then unlink "$cookie"; fi
  rmdir "$scratch"
}
trap cleanup EXIT
docker volume create "$volume" >/dev/null
docker network create "$network" >/dev/null
launch_database() {
  docker run --detach --name "$database" --network "$network" \
    --mount "type=volume,source=$volume,target=/var/lib/postgresql" \
    --mount "type=bind,source=$init_script,target=/docker-entrypoint-initdb.d/01-noted.sh,readonly" \
    -e "POSTGRES_PASSWORD=$postgres_password" -e "NOTED_DB_PASSWORD=$noted_password" "$postgres_image" >/dev/null
  for _ in {1..75}; do
    if docker exec "$database" pg_isready -q -h 127.0.0.1 -U noted -d noted; then
      return
    fi
    sleep 1
  done
  docker logs "$database"
  return 1
}

launch() {
  local db_name=${1:-noted}
  docker run --detach --name "$name" --network "$network" --publish 127.0.0.1::8080 --read-only --cap-drop ALL \
    --security-opt no-new-privileges -e PUBLIC_URL=http://127.0.0.1 \
    -e "DATABASE_URL=postgres://noted:$noted_password@$database:5432/$db_name?sslmode=disable" \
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
launch_database
test "$(docker exec --user postgres "$database" psql -d noted -At -c "SELECT rolsuper FROM pg_roles WHERE rolname='noted'")" = f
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
docker stop "$database" >/dev/null
docker rm "$database" >/dev/null
launch_database
launch
record=$(curl --fail --silent --show-error --cookie "$cookie" "$base/api/v1/notes/$note_id")
[[ "$record" == *'durable markdown'* ]]
docker exec --user postgres "$database" pg_dump -Fc -d noted -f /tmp/noted-fixture.dump
docker exec --user postgres "$database" createdb --owner=noted noted_restore
docker exec --user postgres "$database" pg_restore --exit-on-error -d noted_restore /tmp/noted-fixture.dump
docker stop "$name" >/dev/null
docker rm "$name" >/dev/null
launch noted_restore
record=$(curl --fail --silent --show-error --cookie "$cookie" "$base/api/v1/notes/$note_id")
[[ "$record" == *'durable markdown'* ]]
printf '%s\n' 'Container recreation and PostgreSQL restore both preserved the session and note.'
