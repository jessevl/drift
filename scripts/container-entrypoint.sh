#!/bin/sh
# container-entrypoint.sh — Fixes data-directory ownership, then drops root and starts Drift.
# Based on planneer@a73f6b2:scripts/container-entrypoint.sh
set -eu

# The overrides exist for scripts/container-entrypoint.test.mjs.
DATA_DIR="${DRIFT_DATA_DIR:-/app/pb_data}"
WRITE_TEST="$DATA_DIR/.drift-write-test"
DRIFT_UID="${DRIFT_RUN_UID:-10001}"
DRIFT_GID="${DRIFT_RUN_GID:-10001}"

mkdir -p "$DATA_DIR/storage"

if [ "$(id -u)" = "0" ]; then
  # Only what is not already the app's: on a large files disk a blanket chown -R touches every file at every start.
  # -h keeps symlinks themselves (and never follows them), as chown -R does.
  find "$DATA_DIR" \( ! -user "$DRIFT_UID" -o ! -group "$DRIFT_GID" \) -exec chown -h "$DRIFT_UID:$DRIFT_GID" {} +
  exec su-exec "$DRIFT_UID:$DRIFT_GID" /app/entrypoint.sh "$@"
fi

if ! touch "$WRITE_TEST" 2>/dev/null; then
  cat >&2 <<'MSG'
Drift cannot write to /app/pb_data.

If you are using a bind mount, make sure the host directory exists and is writable by UID/GID 10001:10001.

Example:
  mkdir -p /srv/drift/pb_data
  chown -R 10001:10001 /srv/drift/pb_data

Then restart the container.
MSG
  exit 1
fi

rm -f "$WRITE_TEST"

exec /app/drift "$@"
