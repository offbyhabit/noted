#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 1 || ! $1 =~ ^[a-f0-9]{40}$ ]]; then
  printf 'Usage: bash scripts/verify-candidate.sh <full commit SHA>\n' >&2
  exit 2
fi

sha=$1
api=https://api.github.com/repos/offbyhabit/noted/actions/workflows/quality.yml/runs
if ! run_url=$(curl --silent --show-error --fail --max-time 30 --get "$api" \
  --data-urlencode "head_sha=$sha" --data-urlencode event=push --data-urlencode per_page=20 |
  jq -er --arg sha "$sha" '
    [.workflow_runs[] | select(.head_sha == $sha and .path == ".github/workflows/quality.yml")]
    | sort_by(.run_number) | last
    | select(.status == "completed" and .conclusion == "success") | .html_url'); then
  printf 'The latest quality run for %s has yet to pass.\n' "$sha" >&2
  exit 1
fi

printf 'Verified %s with %s\n' "$sha" "$run_url"
