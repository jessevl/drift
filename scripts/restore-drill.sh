#!/usr/bin/env bash
# restore-drill.sh — Proves a Drift backup restores: fill a running container, back it up, restore it into a fresh
# container and compare item counts and blob checksums. Not part of `make check` (it needs Docker and takes a minute).
#
#   make restore-drill                      # PocketBase backup (hot, through the admin API)
#   BACKUP=copy make restore-drill          # cold copy of the pb_data volume (container stopped first)
#   scripts/restore-drill.sh --walk URL     # only fill and verify an instance you started yourself (compose files)
#
# What the walk does against a Drift at URL: sign up, create a folder, upload files over WebDAV with an app password
# (the sizes straddle the small and streamed paths), read them back and compare SHA-256, make a public link and open it.
# The drill adds: back up container A, start container B on an empty volume restored from the backup, then check that
# B lists the same number of live items, serves every file with the same SHA-256 and still resolves the public link.
#
# Environment: DRILL_IMAGE (default drift:latest), DRILL_PORT_A / DRILL_PORT_B (8590 / 8591), DRILL_PREFIX (container
# and volume name prefix, default drift-drill), BACKUP (pb or copy), DRILL_KEEP=1 (leave containers and volumes).
# Containers and volumes it creates are removed at the end; nothing else is touched.
set -euo pipefail

IMAGE="${DRILL_IMAGE:-drift:latest}"
PORT_A="${DRILL_PORT_A:-8590}"
PORT_B="${DRILL_PORT_B:-8591}"
PREFIX="${DRILL_PREFIX:-drift-drill}"
BACKUP="${BACKUP:-pb}"
ADMIN_EMAIL="drill-admin@example.com"
ADMIN_PASSWORD="drill-admin-password-1"
USER_EMAIL="drill-$$@example.com"
USER_PASSWORD="drill-password-123"
WORK="$(mktemp -d)"
MANIFEST="$WORK/manifest.txt"

need() { command -v "$1" >/dev/null 2>&1 || { echo "restore-drill: $1 is required" >&2; exit 2; }; }
need curl; need jq; need shasum

log() { printf '== %s\n' "$*"; }
fail() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }

wait_healthy() { # url
  for _ in $(seq 1 60); do
    curl -fs "$1/api/health" >/dev/null 2>&1 && return 0
    sleep 1
  done
  fail "$1 did not become healthy"
}

# walk URL: fills the instance and writes $MANIFEST (workspace, user, app password, share token, item total, file hashes).
walk() {
  local url="$1" token ws pw
  log "sign up $USER_EMAIL"
  curl -fs -X POST "$url/api/collections/users/records" -H 'content-type: application/json' \
    -d "{\"email\":\"$USER_EMAIL\",\"password\":\"$USER_PASSWORD\",\"passwordConfirm\":\"$USER_PASSWORD\",\"name\":\"Drill\"}" >/dev/null \
    || fail "sign up refused"
  local auth
  auth="$(curl -fs -X POST "$url/api/collections/users/auth-with-password" -H 'content-type: application/json' \
    -d "{\"identity\":\"$USER_EMAIL\",\"password\":\"$USER_PASSWORD\"}")"
  token="$(jq -r .token <<<"$auth")"
  ws="$(jq -r .record.defaultWorkspace <<<"$auth")"
  [ -n "$ws" ] && [ "$ws" != null ] || fail "the new user has no workspace"

  pw="$(curl -fs -X POST "$url/api/app-passwords" -H "Authorization: $token" -H 'content-type: application/json' \
    -d '{"name":"restore drill"}' | jq -r .password)"
  local dav="$url/dav/$ws"

  log "WebDAV: make a folder, upload files"
  curl -fs -X MKCOL -u "$USER_EMAIL:$pw" "$dav/Drill/" >/dev/null || fail "MKCOL"
  : >"$MANIFEST.files"
  local i size path
  for i in 1 2 3 4 5 6 7 8; do
    size=$((i * i * 40000 + 17)) # 40 KB .. 2.5 MB, never block-aligned
    head -c "$size" /dev/urandom >"$WORK/f$i.bin"
    path="Drill/file-$i.bin"
    [ "$i" -gt 4 ] && path="file-$i.bin"
    curl -fs -X PUT -u "$USER_EMAIL:$pw" --data-binary "@$WORK/f$i.bin" "$dav/$path" >/dev/null || fail "PUT $path"
    printf '%s\t%s\n' "$(shasum -a 256 "$WORK/f$i.bin" | cut -d' ' -f1)" "$path" >>"$MANIFEST.files"
  done
  # A Markdown file with unicode in its name: names survive the backup too.
  printf '# Restore drill\n' >"$WORK/note.md"
  curl -fs -X PUT -u "$USER_EMAIL:$pw" --data-binary "@$WORK/note.md" "$dav/Drill/Notiz%20%C3%BCber%20Caf%C3%A9.md" >/dev/null || fail "PUT unicode name"
  printf '%s\t%s\n' "$(shasum -a 256 "$WORK/note.md" | cut -d' ' -f1)" "Drill/Notiz über Café.md" >>"$MANIFEST.files"

  log "read every file back over WebDAV"
  verify_files "$url" "$ws" "$pw"

  log "public link"
  local id share
  id="$(curl -fs -G "$url/api/collections/items/records" -H "Authorization: $token" \
    --data-urlencode "filter=workspace='$ws' && name='file-5.bin' && deleted=''" | jq -r '.items[0].id')"
  [ -n "$id" ] && [ "$id" != null ] || fail "file-5.bin not found through the record API"
  share="$(curl -fs -X POST "$url/api/items/$id/shares" -H "Authorization: $token" -H 'content-type: application/json' \
    -d '{"allowDownload":true}' | jq -r .token)"
  check_share "$url" "$share"

  {
    echo "$ws"; echo "$pw"; echo "$share"; echo "$id"
    count_items "$url" "$ws" "$token"
  } >"$MANIFEST"
  log "walk ok: $(sed -n 5p "$MANIFEST") live items"
}

count_items() { # url ws token
  curl -fs -G "$1/api/collections/items/records" -H "Authorization: $3" \
    --data-urlencode "filter=workspace='$2' && deleted=''" --data-urlencode "perPage=1" | jq -r .totalItems
}

enc() { jq -rn --arg p "$1" '$p | split("/") | map(@uri) | join("/")'; }

verify_files() { # url ws app-password
  local path want got
  while IFS=$'\t' read -r want path; do
    got="$(curl -fs -u "$USER_EMAIL:$3" "$1/dav/$2/$(enc "$path")" | shasum -a 256 | cut -d' ' -f1)"
    [ "$got" = "$want" ] || fail "checksum of $path: want $want, got $got"
  done <"$MANIFEST.files"
}

check_share() { # url token
  local code
  code="$(curl -s -o /dev/null -w '%{http_code}' "$1/api/public/s/$2")"
  [ "$code" = 200 ] || fail "public link answered $code"
}

if [ "${1:-}" = "--walk" ]; then
  [ -n "${2:-}" ] || fail "usage: restore-drill.sh --walk URL"
  need shasum
  wait_healthy "$2"
  walk "$2"
  rm -rf "$WORK"
  exit 0
fi

need docker

cleanup() {
  if [ "${DRILL_KEEP:-}" != 1 ]; then
    docker rm -f "$PREFIX-a" "$PREFIX-b" >/dev/null 2>&1 || true
    docker volume rm "$PREFIX-a-data" "$PREFIX-b-data" >/dev/null 2>&1 || true
    rm -rf "$WORK"
  fi
}
trap cleanup EXIT

URL_A="http://127.0.0.1:$PORT_A"
URL_B="http://127.0.0.1:$PORT_B"

log "container A ($IMAGE) on $PORT_A"
docker run -d --name "$PREFIX-a" -p "127.0.0.1:$PORT_A:8090" -v "$PREFIX-a-data:/app/pb_data" \
  -e DRIFT_ADMIN_EMAIL="$ADMIN_EMAIL" -e DRIFT_ADMIN_PASSWORD="$ADMIN_PASSWORD" "$IMAGE" >/dev/null
wait_healthy "$URL_A"
walk "$URL_A"
{ read -r WS; read -r PW; read -r SHARE; read -r ITEM_ID; read -r COUNT; } <"$MANIFEST"
# Let the background jobs that follow an upload (thumbnails, extraction) settle so the backup is quiet.
sleep 3

mkdir -p "$WORK/backup"
if [ "$BACKUP" = pb ]; then
  log "PocketBase backup through the admin API"
  SU="$(curl -fs -X POST "$URL_A/api/collections/_superusers/auth-with-password" -H 'content-type: application/json' \
    -d "{\"identity\":\"$ADMIN_EMAIL\",\"password\":\"$ADMIN_PASSWORD\"}" | jq -r .token)"
  [ -n "$SU" ] && [ "$SU" != null ] || fail "the superuser could not sign in"
  curl -fs -X POST "$URL_A/api/backups" -H "Authorization: $SU" -H 'content-type: application/json' -d '{"name":"drill.zip"}' >/dev/null \
    || fail "backup was refused"
  FT="$(curl -fs -X POST "$URL_A/api/files/token" -H "Authorization: $SU" | jq -r .token)"
  curl -fs "$URL_A/api/backups/drill.zip?token=$FT" -o "$WORK/backup/drill.zip" || fail "backup download"
  ls -l "$WORK/backup/drill.zip"
  docker volume create "$PREFIX-b-data" >/dev/null
  # busybox unzip is in the Alpine base of the Drift image; the files are then owned by the Drift user by the entrypoint.
  docker run --rm -v "$PREFIX-b-data:/app/pb_data" -v "$WORK/backup:/backup:ro" --entrypoint sh "$IMAGE" \
    -c 'cd /app/pb_data && unzip -q /backup/drill.zip && ls'
else
  log "cold copy of pb_data (container A stopped)"
  docker stop "$PREFIX-a" >/dev/null
  docker volume create "$PREFIX-b-data" >/dev/null
  docker run --rm -v "$PREFIX-a-data:/from:ro" -v "$PREFIX-b-data:/to" --entrypoint sh "$IMAGE" -c 'cp -a /from/. /to/'
fi

log "container B on $PORT_B, started on the restored volume"
docker run -d --name "$PREFIX-b" -p "127.0.0.1:$PORT_B:8090" -v "$PREFIX-b-data:/app/pb_data" "$IMAGE" >/dev/null
wait_healthy "$URL_B"

log "verify B"
TOKEN_B="$(curl -fs -X POST "$URL_B/api/collections/users/auth-with-password" -H 'content-type: application/json' \
  -d "{\"identity\":\"$USER_EMAIL\",\"password\":\"$USER_PASSWORD\"}" | jq -r .token)"
[ -n "$TOKEN_B" ] && [ "$TOKEN_B" != null ] || fail "the user cannot sign in on B"
GOT="$(count_items "$URL_B" "$WS" "$TOKEN_B")"
[ "$GOT" = "$COUNT" ] || fail "live items: A had $COUNT, B has $GOT"
verify_files "$URL_B" "$WS" "$PW"
check_share "$URL_B" "$SHARE"
log "restore drill passed ($BACKUP): $COUNT live items, $(wc -l <"$MANIFEST.files" | tr -d ' ') files with equal SHA-256, public link resolves"
