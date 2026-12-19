#!/usr/bin/env bash
# Seeds a Drift server with files and photos: builds the backend,
# starts `drift serve` on 127.0.0.1:<port> on a fresh data directory, serves frontend/dist (run `npm run build` in frontend/
# first; it is built here when missing), seeds through the HTTP API (sample-drive-photos.mjs), waits for the thumbnail,
# place, memory and duplicate jobs, prints the login and leaves the server running.
# Usage: scripts/sample-drive-photos.sh [port] [data-dir]     start (default 8150, backend/data-sample)
#        scripts/sample-drive-photos.sh --stop [port]          stop the server of that port
#        scripts/sample-drive-photos.sh --save [port] <dir>    stop that server, copy its seeded data to <dir>, start it again
# SAMPLE_SNAPSHOT=<dir> starts from a copy of a saved seed instead of seeding through the API: seconds instead of minutes,
# for everyone who needs the same data (the server applies any newer migrations on start).
# Pictures come from picsum.photos and are cached in ~/.cache/drift-sample-photos (SAMPLE_PHOTO_CACHE moves it).
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
# Signals the server and waits until it has exited (an immediate reseed would otherwise wipe a directory it still writes to).
stop_pid() {
  kill "$1" 2>/dev/null || return 0
  for _ in $(seq 1 100); do kill -0 "$1" 2>/dev/null || return 0; sleep 0.2; done
  kill -9 "$1" 2>/dev/null || true
  for _ in $(seq 1 25); do kill -0 "$1" 2>/dev/null || return 0; sleep 0.2; done
}
if [ "${1:-}" = "--stop" ]; then
  pidfile="$root/backend/data-sample-${2:-8150}.pid"
  if [ -f "$pidfile" ]; then stop_pid "$(cat "$pidfile")"; rm -f "$pidfile"; echo "stopped"; else echo "no server recorded for port ${2:-8150}"; fi
  exit 0
fi
if [ "${1:-}" = "--save" ]; then
  port="${2:-8150}"; dest="${3:?usage: --save [port] <dir>}"
  pidfile="$root/backend/data-sample-$port.pid"
  [ -f "$pidfile" ] || { echo "no server recorded for port $port" >&2; exit 2; }
  data="$(tr '\0' '\n' < "/proc/$(cat "$pidfile")/cmdline" | sed -n 's/^--dir=\(.*\)\/pb$/\1/p')"
  [ -f "$data/.sample-data" ] || { echo "the server on $port does not run sample data" >&2; exit 2; }
  if [ -e "$dest" ] && [ ! -f "$dest/.sample-data" ]; then echo "$dest exists and is not sample data directory" >&2; exit 2; fi
  # Copied while stopped: a live SQLite file with its WAL would copy torn.
  stop_pid "$(cat "$pidfile")"; rm -f "$pidfile"
  rm -rf "$dest"; mkdir -p "$dest"; cp -a "$data/pb" "$data/.sample-data" "$dest/"
  echo "saved $data to $dest; start it again with: SAMPLE_SNAPSHOT=$dest scripts/sample-drive-photos.sh $port $data"
  exit 0
fi
port="${1:-8150}"
data="${2:-$root/backend/data-sample}"
pidfile="$root/backend/data-sample-$port.pid"
[ "$port" != 8090 ] || { echo "port 8090 is for make dev; pick another" >&2; exit 2; }
# A previous run of this seed on this port goes first; a data directory is only wiped when this script made it.
if [ -f "$pidfile" ]; then stop_pid "$(cat "$pidfile")"; rm -f "$pidfile"; fi
if [ -e "$data" ] && [ ! -f "$data/.sample-data" ]; then
  [ -z "$(ls -A "$data" 2>/dev/null)" ] || { echo "$data exists and is not sample data directory; pick another" >&2; exit 2; }
fi
rm -rf "$data"
mkdir -p "$data"
touch "$data/.sample-data"
snapshot="${SAMPLE_SNAPSHOT:-}"
if [ -n "$snapshot" ]; then
  [ -f "$snapshot/.sample-data" ] && [ -d "$snapshot/pb" ] || { echo "$snapshot is not saved sample data" >&2; exit 2; }
  cp -a "$snapshot/pb" "$data/pb"
fi
(cd "$root/backend" && CGO_ENABLED=0 go build -o drift ./cmd/drift)
[ -d "$root/frontend/dist" ] || (cd "$root/frontend" && npm run build)
DRIFT_ADMIN_EMAIL=owner@example.test DRIFT_ADMIN_PASSWORD=sample-pass-1 DRIFT_REGISTRATION_CLOSED=false \
  DRIFT_FRONTEND_DIR="$root/frontend/dist" \
  setsid "$root/backend/drift" serve --http="127.0.0.1:$port" --dir="$data/pb" > "$data/server.log" 2>&1 &
echo $! > "$pidfile"
for _ in $(seq 1 60); do
  curl -fs "http://127.0.0.1:$port/api/health" > /dev/null 2>&1 && break
  sleep 1
done
curl -fs "http://127.0.0.1:$port/api/health" > /dev/null || { echo "server did not start; see $data/server.log" >&2; exit 1; }
if [ -n "$snapshot" ]; then
  echo "Started from the saved seed $snapshot. Sign in at http://127.0.0.1:$port as owner@example.test / sample-pass-1 (Sam: sam@example.test / sample-pass-1)."
else
  node "$root/scripts/sample-drive-photos.mjs" "$port"
fi
echo "Server running (pid $(cat "$pidfile")); stop it with: scripts/sample-drive-photos.sh --stop $port"
