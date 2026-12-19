#!/usr/bin/env bash
# Starts a fresh Drift backend on <port> with data in <data dir>, serving a copy of the production build in frontend/dist,
# and fills the demo user's workspace with tasks and pages: a second
# member (Sam), ~14 task lists with ~180 tasks, ~60 pages in nested trees and a week of journal entries.
# Build first: `cd backend && go build -o drift ./cmd/drift` and `cd frontend && npm run build` (both are git-ignored).
# Usage: scripts/sample-tasks-pages.sh <port> <data dir>      Sign in as demo@drift.example or sam@drift.example, password drift-sample.
#        scripts/sample-tasks-pages.sh --save <data dir> <dir>  stop the server of that seed, copy its data to <dir>, start it again
# SAMPLE_SNAPSHOT=<dir> starts from a copy of a saved seed instead of seeding through the API: seconds instead of minutes,
# for everyone who needs the same data (the server applies newer migrations on start). The seed's dates are
# relative to the day it was made, so save a new one each day.
# The server keeps running in the background; its pid is in <data dir>.pid next to the data (printed at the end).
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"

# Signals the server and waits until it has exited (copying or wiping a directory it still writes to would tear its SQLite files).
stop_pid() {
  kill "$1" 2>/dev/null || return 0
  for _ in $(seq 1 100); do kill -0 "$1" 2>/dev/null || return 0; sleep 0.2; done
  kill -9 "$1" 2>/dev/null || true
}

start() { # port data
  export DRIFT_FRONTEND_DIR="$2.dist" DRIFT_DEMO=1 DRIFT_DEMO_PASSWORD=drift-sample DRIFT_REGISTRATION_CLOSED=false
  nohup "$root/backend/drift" serve --http="127.0.0.1:$1" --dir="$2" > "$2.log" 2>&1 &
  echo $! > "$2.pid"
  echo "$1" > "$2.port"
  for _ in $(seq 1 60); do
    curl -sf "http://127.0.0.1:$1/api/health" > /dev/null && return 0
    sleep 0.5
  done
  echo "sample-tasks-pages: the server did not start (see $2.log)" >&2
  exit 1
}

if [ "${1:-}" = "--save" ]; then
  data="${2:?usage: sample-tasks-pages.sh --save <data dir> <dir>}"; dest="${3:?usage: sample-tasks-pages.sh --save <data dir> <dir>}"
  [ -f "$data/.sample-data" ] && [ -f "$data.pid" ] && [ -f "$data.port" ] || { echo "sample-tasks-pages: $data is not a running sample server" >&2; exit 2; }
  if [ -e "$dest" ] && [ ! -f "$dest/.sample-data" ]; then echo "sample-tasks-pages: $dest exists and is not a saved seed" >&2; exit 2; fi
  stop_pid "$(cat "$data.pid")"
  rm -rf "$dest"; mkdir -p "$(dirname "$dest")"; cp -a "$data" "$dest"
  start "$(cat "$data.port")" "$data"
  echo "Saved to $dest; start another server from it with: SAMPLE_SNAPSHOT=$dest scripts/sample-tasks-pages.sh <port> <data dir>"
  exit 0
fi

port="${1:?usage: sample-tasks-pages.sh <port> <data dir>}"
data="${2:?usage: sample-tasks-pages.sh <port> <data dir>}"
[ -x "$root/backend/drift" ] || { echo "sample-tasks-pages: build backend/drift first" >&2; exit 2; }
[ -f "$root/frontend/dist/index.html" ] || { echo "sample-tasks-pages: build frontend/dist first" >&2; exit 2; }
[ "$port" != 8090 ] || { echo "port 8090 is for make dev; pick another" >&2; exit 2; }
# A data directory is only wiped when this script made it.
if [ -e "$data" ] && [ ! -f "$data/.sample-data" ] && [ -n "$(ls -A "$data" 2>/dev/null)" ]; then
  echo "sample-tasks-pages: $data exists and is not sample data directory; pick another" >&2; exit 2
fi
rm -rf "$data" "$data.dist"
mkdir -p "$(dirname "$data")"
cp -R "$root/frontend/dist" "$data.dist"
snapshot="${SAMPLE_SNAPSHOT:-}"
if [ -n "$snapshot" ]; then
  [ -f "$snapshot/.sample-data" ] || { echo "sample-tasks-pages: $snapshot is not a saved seed" >&2; exit 2; }
  cp -a "$snapshot" "$data"
else
  mkdir -p "$data"
  touch "$data/.sample-data"
fi
start "$port" "$data"
[ -n "$snapshot" ] || node "$root/scripts/sample-tasks-pages.mjs" "http://127.0.0.1:$port"
echo "Server pid $(cat "$data.pid") on port $port; stop it with: kill \$(cat $data.pid)"
