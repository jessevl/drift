# Deploying Drift

| File | What it runs |
| --- | --- |
| `docker-compose.yml` | Drift alone, one container. The default. It passes the common settings of [docs/configuration.md](../docs/configuration.md) through from your shell or a `.env` file beside it. |
| `yard.yml` | Drift as an app on Yard: pinned image, health check, port on `127.0.0.1` only, `./data` bind, `yard.*` labels (`yard.files` names the blob folder, which Yard may mount from another disk; `yard.backup.index` names the folder of the index of file names, which Yard reads from a backup to restore files by name; `yard.backup.restore` names the routes that take chosen files straight back into Drift, [api/suite-restore.md](../docs/api/suite-restore.md)). Yard fills its three variables and makes the one claim call (see below). |

```sh
docker compose -f deploy/docker-compose.yml up -d
```

Word, Excel and PowerPoint files are edited in the browser; there is no editor container to run ([docs/guides/OFFICE.md](../docs/guides/OFFICE.md)).

## Setup from Yard

Yard deploys `yard.yml` with `DRIFT_PUBLIC_URL`, `DRIFT_SETUP_TOKEN` (64 hex) and `DRIFT_TRUSTED_PROXY_HEADERS` (`X-Forwarded-For`; saved into PocketBase's trusted proxy setting at start), then calls `POST /api/setup/claim` once on `127.0.0.1:8090` with the token. Drift makes the first user (the owner, who is also the PocketBase superuser) and a personal workspace, with no password anyone knows, and answers with a link, `<DRIFT_PUBLIC_URL>/claim/<secret>`, that works for one hour and once. The person opens it, chooses a password and is signed in. While the token is set and the claim is unspent, registration is closed; leave the variables unset everywhere else and Drift prints its own one-time owner link at start instead (sign-up is closed by default; `DRIFT_REGISTRATION_CLOSED=false` opens it once the owner exists). The PocketBase superuser only works from home, loopback and tailnet addresses; behind your own reverse proxy set `DRIFT_TRUSTED_PROXY_HEADERS` or every client looks local. The contract is [api/setup.md](../docs/api/setup.md).

## Reverse proxy and client addresses

The auth, lookup and public link rate limits, the WebDAV sign-in block and the file request limits are keyed by client address. Behind a reverse proxy, pass the client address in a forwarded header and set PocketBase's trusted-proxy headers (Settings, Application, trusted proxy headers, for example `X-Forwarded-For`); otherwise every client shares the proxy's address and one bucket. The rate limit windows and the link password cookie key survive restarts (they are kept in `pb_data`).

## Running the image

`make docker-build` builds the image and `make docker-run` starts it; `docker compose -f deploy/docker-compose.yml up -d` does both. Set `DRIFT_IMAGE` to use an image you built. The entrypoint gives the volume to the user `drift` (UID 10001), which runs the app. Port 8090 must be free on the host; to publish another one, change `ports:` in the file or add an override file with `ports: !override`.

`scripts/restore-drill.sh --walk URL` checks a running Drift from the outside: it signs up, makes a folder, uploads files over WebDAV, reads them back and opens a public link.

### Accounts and recovery

The first user is the owner, and the owner is the PocketBase superuser: same e-mail, same password, kept in step when either changes in Settings. Drift has no e-mail reset (a self-hosted install has no mail server), so a forgotten password is reset in one of two ways:

- **Yard**: "Reset the admin password" on the app's page restarts Drift with `DRIFT_RESET_ADMIN_PASSWORD` set.
- **The environment**: start the container with `DRIFT_RESET_ADMIN_PASSWORD` (8 characters to 71 bytes) and optionally `DRIFT_RESET_ADMIN_EMAIL` (the account; the owner when unset), then remove the variable again. It ends every session of that account and counts an open setup claim as spent.

A superuser that is not the owner is made on the command line; the binary is `/app/drift`, and `docker exec` runs as root by default, so name the user the container runs as:

```sh
docker exec -u 10001:10001 <container> /app/drift superuser upsert <email> <password>
```

Standalone, `DRIFT_ADMIN_EMAIL` and `DRIFT_ADMIN_PASSWORD` create the owner and its superuser on an empty database; on a database with users they do nothing.

### Backups

Everything Drift stores is in `pb_data`: `data.db` (items, versions, users, settings), `auxiliary.db`, `share_cookie.key` and `storage/` (blobs, content-addressed and immutable). Two ways to back it up:

- **PocketBase's backup** (preferred, safe while Drift runs): sign in as the superuser at `/_/` (needs `DRIFT_ALLOW_ADMIN_UI=true`; the superuser is the owner, with the owner's e-mail and password), Settings, Backups, or `POST /api/backups` with a superuser token and `GET /api/backups/<name>?token=<file token>` to download the zip. Restoring is unzipping it into an empty `pb_data` before the first start.
- **A cold copy**: stop the container, copy the volume (`docker run --rm -v drift-data:/from:ro -v backup:/to alpine cp -a /from/. /to/`), start it again.

A copy of `pb_data` taken while Drift runs can catch the database between two writes; use the first way or stop the container.

**The files are readable by name in any backup.** Drift writes a plain-text table of contents next to the blobs, `pb_data/storage/index/` (one `<workspace id>.tsv` per workspace and a `README.txt`): every night at 04:30, once in the background after a start for any workspace whose index is missing or out of date, and when the container stops cleanly if anything changed (within 5 seconds, or the previous files stay). Yard and `docker stop` stop Drift before a backup, so the index in the backup matches it. `drift index` writes it by hand (`docker exec -u 10001:10001 <container> /app/drift index`). With S3 storage the index is written into the bucket as `index/<id>.tsv`.

To get folders back from a restored backup, or from the files disk alone, without a running Drift: `drift tree --data <pb_data> --out <empty folder>` (add `--link` to hard-link instead of copy, `--trash`, `--workspace`, `--path`, `--from-index`, `--dry-run`). It never writes to `--data`. As a container: `docker run --rm -v <restored pb_data>:/data:ro -v <target>:/out <image> tree --data /data --out /out`. See [docs/guides/BACKUPS.md](../docs/guides/BACKUPS.md). Settings, Storage, "Download everything (.zip)" gives the same folders as a zip for one workspace.

### The restore drill

`make restore-drill` (`scripts/restore-drill.sh`, needs Docker, `curl`, `jq` and `shasum`; about a minute) starts a container from `drift:latest`, fills it with a folder, uploads over WebDAV and a public link, backs it up, starts a second container on a fresh volume restored from the backup, and checks that it lists the same number of live items, serves every file with the same SHA-256, accepts the same user and still resolves the public link. `BACKUP=copy make restore-drill` uses the cold copy instead. Ports, image and name prefix are variables (see the script header); it removes its own containers and volumes.

## Storage marker

On its first start Drift writes `pb_data/storage/.drift-files` holding the instance id kept in `pb_data/.drift-instance`. On every later start, if the database lists files but the marker is missing (and the folder is empty) or names another instance, Drift logs why and exits non-zero, so a missing or swapped files disk never gets an empty library written over it. A folder that has content but no marker is adopted. Installs on S3 are not guarded. The entrypoint chowns only what the app user does not own yet.

## Linked folders

`DRIFT_LINKED=<name>:/linked/<name>,…` shows folders of the server's disk, mounted read-only into the container (`- /srv/media:/linked/media:ro`), at the top of Drive. Drift lists them live, previews their files, searches them by name and copies them into Drive on request; it never writes to them and never follows a symlink out of them. Workspace owners choose which members see each one. See [api/linked.md](../docs/api/linked.md).
