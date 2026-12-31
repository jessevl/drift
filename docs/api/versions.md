# Versions, Save to drive, storage

Source: `backend/internal/versions`, `internal/items/saveasset.go`, `internal/uploads/storage.go`, `migrations/008_workspace_settings.go`.

## Versions

A file's history is its `file_versions` rows. Each points at an immutable blob; the item's `currentVersion` names the current one.

| Endpoint | Behaviour |
| --- | --- |
| `GET /api/items/{id}/versions` | `{versions: [{id, created, size, mime, label, createdBy, createdByName, sha, current, edited}]}`, newest first; `edited` marks a version saved by the photo editor ([image-edit.md](image-edit.md)). 404 for anything but a live file. |
| `POST /api/items/{id}/versions/{vid}/restore` | Adds a **new** version on the old version's blob (history is never rewritten; no bytes are copied, `refCount` +1, quota unchanged), with the old version's `meta` and `editBase` (a restored photo edit keeps its recipe and its original, so the editor reopens it with its sliders), updates the item's size and type and the ancestors' sizes, drops thumbnails and queues new ones. Returns the new list. 400 when `vid` is already current. |
| `PATCH /api/items/{id}/versions/{vid}` | Body `{"label": "..."}` (at most 200 characters; empty clears). A labelled version is kept forever. Returns the list. |

Download a version with `GET|POST /api/items/{id}/download?version=<vid>` (see downloads.md).

### Retention

Per file, a version is kept when it is one of the newest **N**, **or** younger than **D** days, **or** labelled, **or** current, **or** the original of a photo edit (another version names it as its `editBase`; the editor reopens it with the recipe, see [image-edit.md](image-edit.md)). Once no version refers to it, an original follows the usual rule. (The label "Edited in the document editor" that the editor's saves carry, does not count as a label here.) Defaults N = 20, D = 30. Per workspace, `workspaces.settings` is a JSON object read as `{"versions": {"keep": N, "days": D}}`; owners and admins write it through the normal workspace update. Out-of-range values (keep outside 1-1000, days outside 0-3650) fall back to the defaults.

The job runs daily at 03:50 (`versions.Prune(app, now)`, testable with a fake clock). A pruned version releases its blob reference; the bytes and the workspace's `storageUsed` shrink when blob garbage collection removes the unreferenced blob after its 24-hour grace period.

## Pages (page history)

Source: `backend/internal/doclog`, `backend/internal/versions/pages.go`, `migrations/018_doc_versions.go`. Types with `versioned: true` in `shared/item-types.json` (pages; whiteboards too) keep **snapshots of `doc`**, not patches. The same routes as for files answer for them, chosen by the item's type; files keep the behaviour above.

A snapshot is a `doc_versions` row (`item`, `blob`, `hash`, `size`, `kind`, `label`, `createdBy`, `editors`, `blocks`, `textLen`, `created`; index `(item, created)`) pointing at a blob with the gzip (level 6) of the canonical JSON of `doc` (keys sorted), stored through `blobs.Store.Ingest`: identical documents share one blob, also across items. Assets mentioned by a snapshot are not copied; `doc_version_assets` holds a reference on each so blob GC keeps them and `blobs.CanRead` lets members load them in an old version. The snapshot's own bytes are never readable through `/api/blobs`. `doc` is not in listings or realtime payloads, and neither is anything about versions.

| Endpoint | Behaviour |
| --- | --- |
| `GET /api/items/{id}/versions[?after=<vid>]` | `{versions: [{id, created, createdBy, createdByName, editors: [{id, name}], kind, label, size, blocks, textLen, current}], next}` newest first, 50 per page. The first page starts with the virtual **current** version (`id: "current"`, `current: true`, `created` = last edit). `next` is the cursor for `after`, empty on the last page. |
| `GET /api/items/{id}/versions/{vid}/doc` | The snapshot's document (canonical JSON). `Cache-Control: private, max-age=31536000, immutable` (`no-store` for `vid=current`, which returns the live document). 404 for a thinned id. |
| `GET /api/items/{id}/versions/{vid}/text` | `text/plain`, one block per line with a type marker (`# `, `## `, `- `, `1. `, `[ ] `/`[x] `, `> `, `---`), indented two spaces per depth. For comparison. `vid=current` works. |
| `POST /api/items/{id}/versions` | `{label}` (1 to 200 characters) takes a `named` snapshot now, even when the document equals the latest one (the row then shares the blob). `{version}`. |
| `PATCH /api/items/{id}/versions/{vid}` | `{label}`. A label turns the snapshot into `named` (never thinned); an empty label returns a `named` one to `auto`. `{version}`. |
| `DELETE /api/items/{id}/versions/{vid}` | 204. The latest snapshot cannot be deleted (400). Blob references are released; bytes go with the normal GC. |
| `POST /api/items/{id}/versions/checkpoint` | 204, idempotent. The leave trigger (clients send it with `fetch(..., {keepalive: true})` when the editor unmounts or the tab hides; `sendBeacon` cannot carry the auth header). Queues a `leave` snapshot when the page is dirty and the last snapshot is at least 60 seconds old. Limited to 30 per minute per person (429). |
| `POST /api/items/{id}/versions/{vid}/restore` | Saves a `restore-point` snapshot of the current state (unless it equals the latest snapshot), writes the snapshot into `items.doc` through the normal record save (so `docText`, `excerpt`, `previewStructured`, `item_links`, `item_assets`, FTS and counters are recomputed and the realtime update goes out), logs `restored` (`data.version` = the label or the time of the version) and takes an `auto` snapshot of the result. Returns the item (no `doc`) plus `restorePoint`, the snapshot id that undoes the restore (restore it the same way). 400 when `vid` equals the current document, 404 for a thinned id. |

Everything needs workspace membership (403 otherwise). Workspaces have no read-only role, so every member may label, delete, restore and checkpoint.

### When snapshots are taken

Edit state lives in memory per item (`doclog.Tracker`); a save only updates a map, rebuilt after a restart from `items.updated` (`Recover`). A snapshot job (`doc_snapshot`, concurrency 2, deduplicated by item) re-reads the committed `doc` and is skipped when its hash equals the latest snapshot's.

1. **Idle:** 5 minutes after the last edit (a per-item timer plus the `drift_doc_snapshot_sweep` cron every minute). `DRIFT_DOC_SNAPSHOT_IDLE` (a Go duration such as `2s`) shortens the window; it exists for the e2e tests only.
2. **Long session:** 30 minutes since the last snapshot (or the first edit) while edits keep coming.
3. **Leave:** the checkpoint endpoint.
4. **Manual:** `POST .../versions`.
5. **Before a restore:** the restore point.

Attribution: `createdBy` is the last editor of the window, `editors` everyone who edited in it. A page without history gets its previous state as an `auto` baseline the first time it is edited after a start. Documents over 5 MB are snapshotted at most every 15 minutes.

### Thinning

`drift_doc_versions_thin` runs daily at 04:10 (after the file-version retention at 03:50) over items with more than three snapshots. The pure function `doclog.Keep(snaps, now, policy)` keeps: everything from the last 24 hours; one per clock hour up to 7 days old; one per day up to 30 days; one per ISO week after that, until the cap (`versions.pageDays`, default **365**; `versions.keepAllPages: true` switches the cap off); always the `named` snapshots, `restore-point`s younger than 30 days, the latest and the first. Deleting releases blob references (and the asset references) and quota shrinks when GC collects the bytes.

### Editing activity

`action: "edited"`: one row per (person, page, editing session), `item` = the page, `created` = session start, `data = {name, type, parent, count, names, edits, last}`. A session continues while saves arrive within 30 minutes of each other. The first save inserts the row, later saves update it at most once a minute (in memory otherwise), and after a restart the person's latest `edited` row of the page younger than 30 minutes is continued. A restore ends everyone's session on the page and logs `restored` instead.

## `POST /api/assets/{sha}/save`

"Save to drive". Body `{workspace, parent, name}` (`parent` `""` or `"root"` for the workspace root; `workspace` is taken from `parent` when that is a folder). Creates a `file` item whose first version references the workspace's existing blob for the inline asset: no bytes move, `storageUsed` does not change, `refCount` +1. A taken name gets `name (2).ext`. `201 {item}`. 404 when the hash is not an inline asset of the workspace, 403 for non-members.

The reverse, "Make inline copy", is a client action: replace the file embed with an inline asset block whose `src` is `asset:<sha>` of the file's current version (`sha` is in the version list); the server derives `item_assets` when the document is saved.

## `GET /api/workspaces/{id}/storage`

`{used, quota, breakdown: [{kind, count, bytes}], trash: {kind, count, bytes}, clearing: {kind, count, bytes}, pageHistory: {kind, count, bytes}, largest: [{id, name, size, mime, parent}], retention: {keep, days}}`. `used` is `storageUsed` (every distinct blob once, including old versions and trash); `quota` is the workspace's `quotaBytes` or `DRIFT_DEFAULT_QUOTA_GB` (0 = unlimited). `breakdown` adds up the current size of live items by kind (`images`, `video`, `audio`, `documents`, `archives`, `other`, `native`), so it can be smaller than `used`. `trash` adds up trashed items, which still count in `used`; `clearing` is stored content nothing uses any more that counts in `used` until the server removes it (within minutes after a permanent deletion, otherwise after its grace period); `pageHistory` is the page and whiteboard snapshots (their gzip blobs), a slice of its own that is not in `breakdown`. `largest` lists the ten biggest live files.
