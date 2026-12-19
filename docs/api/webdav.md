# WebDAV and App Passwords API

Implemented in `backend/internal/webdav`. The user guide is `docs/guides/WEBDAV.md`.

## App passwords: `/api/app-passwords`

All three need a signed-in user (PocketBase token). The `app_passwords` collection has no API rules: it is reachable only through these endpoints, so the hash never leaves the server.

| Request | Response |
| --- | --- |
| `GET /api/app-passwords` | `[{"id", "name", "kind", "platform", "model", "grantId", "created", "lastUsed"}]`, newest first. `kind` is `dav` or `device` (a linked phone, [devices.md](devices.md)); `platform` and `model` are the phone's own words and `grantId` the link grant it came from (all `""` for `dav`). `lastUsed` is `""` until the password signs in; it is updated at most once a minute. |
| `POST /api/app-passwords` `{"name"}` | `{"id", "name", "password", "username"}`. `password` is shown once. 400 for an empty or over-100-character name, or more than 50 passwords. |
| `PATCH /api/app-passwords/{id}` `{"name"}` | `204`; `400` for an empty or over-100-character name, `404` if the password is not the caller's. |
| `DELETE /api/app-passwords/{id}` | `204`; `404` if the password is not the caller's. Takes effect on the next WebDAV request or session, for both kinds. |

`POST`, `PATCH` and `DELETE` answer `403` to the token of a device session ([devices.md](devices.md)): only a session a person opened themselves manages credentials.

A **device secret** (kind `device`, linked from a phone with `POST /api/devices/claim`) is an app password too, but it does not work for WebDAV: it only opens API sessions. A `dav` password works for WebDAV with the account's e-mail address as the user name and never opens a session. The 50-password limit counts both kinds, and the "At most 50" message names both.

A password is `<id>.<secret>`: the record id and 160 random bits (base32). The server stores a bcrypt hash of the secret, and remembers a successful check in memory (a SHA-256 of the whole string plus the hash it matched) so a request does not pay for bcrypt every time.

## WebDAV: `/dav/{workspaceId}/{path...}`

Methods: `OPTIONS GET HEAD PUT DELETE PROPFIND PROPPATCH MKCOL COPY MOVE LOCK UNLOCK`, built on `golang.org/x/net/webdav` with a filesystem over the item tree (`app.DB()` SQL, never the record API on hot paths).

**Sign-in:** HTTP Basic with the account's email address (or user id) and an app password. `401` with `WWW-Authenticate` for missing or wrong credentials, `403` when the user is not a member of the workspace, `429` (`Retry-After`) when the password exceeds `DRIFT_WEBDAV_RATE` requests a second (default 200, burst of four seconds) or the address has had 20 failed sign-ins in a minute. `OPTIONS` is answered without credentials.

**Before the handler:**

- `PROPFIND` with `Depth: infinity`: `403` with `<D:propfind-finite-depth/>`. A missing `Depth` is read as `1`.
- `PROPFIND` and `PROPPATCH` bodies that declare an empty namespace (`xmlns:a=""`): `400`.

### Mapping

| Item | In WebDAV |
| --- | --- |
| Folder | Collection |
| File | File. ETag is `"<sha256>"` of the current version; size and type come from the version. |
| Page, task list, whiteboard | File named with its extension. `GET` streams the package (`pkg.Write`); the size is exact (`pkg.Size`). ETag is `"<id>-<updated>"`, the same value the REST download returns. Content type `application/zip`. |
| Page folder (a page with subpages) | One file `Budget.dpages`, never a collection; subpages and the folder's own name are not part of the tree. `GET` and `HEAD` give its `.dpages` package (exact size from metadata, `Range` works); the ETag is `"<folder id>-<newest update in the subtree>.<live item count>"`, so it changes when any subpage changes, is added or is removed. `PUT` follows the rules of other native files (a matching `If-Match` replaces the page folder in place, a stale or missing one makes `Budget (conflict).dpages`); a `PUT` to a new `X.dpages` creates a page folder. Move, rename, copy and delete work. Listing sizes build the package, so a folder of many page folders costs more than one of plain files. |
| Hidden items | `._*` and `.DS_Store` created over WebDAV have `hidden = 1`: listed and readable over WebDAV, never in the app's listings, search, storage report, or `lazyCount`. Deleting one purges it. |

Names are matched by the same Unicode folding as the item domain (`items.nameKey`). Paths resolve with one indexed query per segment, behind an LRU of path to item id (50,000 entries) that is checked against the row on use and dropped whenever `items.Epoch()` changes (rename, move, trash, promote).

### Writes

- **`PUT`** streams the body to `<data dir>/tmp/webdav/`, checks the quota (`507`), and calls `uploads.Service.Complete`, the same path as browser uploads (blob ingest, version row, counters, realtime). A `PUT` of a plain file whose bytes hash to the current version creates no version and succeeds with the current ETag.
  - New name: created; `.dpage`, `.dtasks` and `.dboard` bodies must be packages (otherwise stored as a plain file with a warning, as for uploads).
  - Existing plain file: a new version, unless `If-Match` is sent and does not match.
  - Existing native item: replaced only when `If-Match` equals its current ETag (or `*`). Otherwise the upload is saved as `Name (conflict).ext` (suffixed `(2)`, ... if taken): `201`, `Location` of the copy, `X-Drift-Conflict: true`, the copy's `ETag`. The original is untouched.
  - A collection at the path: `405`. A missing parent: `409`.
- **`MKCOL`** creates a folder (`405` exists, `409` no parent). **`DELETE`** soft-deletes (hidden items are purged). **`MOVE`** is a rename and/or `items.Move` in one transaction; native items must keep their extension. **`COPY`** is `items.CopyAll` (no 1,000-item cap, holds the write lock) followed by a rename to the destination name; `Depth: 0` on a folder creates an empty folder; `Overwrite: F` answers `412` if the destination exists; the destination is checked against locks.
- Every write announces the folders it changed (`realtime.NotifyFolders`).

### Properties and locks

Live properties are computed. **Dead properties** (`PROPPATCH`) are stored in `items.meta.dav` and do not change `updated` or the ETag; they copy with `COPY`. DAV: properties are protected (`403`), and a failed patch fails all of its instructions (`424` for the rest). **Locks** are `webdav.NewMemLS()` per workspace: exclusive only, not persisted across restarts.

**Quota** (RFC 4331): every folder answers `DAV:quota-used-bytes` (what the workspace stores) and `DAV:quota-available-bytes` (what its limit leaves, or the free space where the files are stored when that is less or when there is no limit) when a `PROPFIND` names one of them. They are not part of `allprop`, so listings do not carry or pay for them, and the figures are read once per request. Without a limit and with files on S3, `quota-available-bytes` is left out (the RFC's "not limited"). Windows Explorer never asks for them and shows its own system drive's figures.

### Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `DRIFT_WEBDAV_RATE` | 200 | Requests a second per app password |
| `DRIFT_WEBDAV_LOG` | off | `1` logs one line per request (errors are always logged) |
