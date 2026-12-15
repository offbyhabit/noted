#!/usr/bin/env bash
set -euo pipefail

: "${NOTED_DB_PASSWORD:?Supply NOTED_DB_PASSWORD to provision the noted PostgreSQL role}"
psql -X --username "$POSTGRES_USER" --dbname postgres --set ON_ERROR_STOP=1 <<'SQL'
\getenv password NOTED_DB_PASSWORD
CREATE ROLE noted LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD :'password';
CREATE DATABASE noted OWNER noted;
REVOKE CONNECT ON DATABASE noted FROM PUBLIC;
REVOKE CONNECT ON DATABASE postgres FROM PUBLIC;
SQL
