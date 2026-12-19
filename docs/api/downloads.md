# Downloads, zip, jobs

All endpoints need a signed-in workspace member. Source: `backend/internal/export` (`download.go`, `zip.go`, `auth.go`), `internal/blobs` (`Store.Serve`, `presign.go`), `internal/jobs/jobs.go` (binds Frameer's `jobs/routes.go`).

## `GET|POST /api/items/{id}/download`

- **Native item** (page, task list, whiteboard): its package (`?format=md|json` for pages and plain JSON; see [search-export.md](search-export.md)).
- **File:** the current version's bytes as an attachment, `Range` supported (`206`, `Accept-Ranges`), `ETag` is the blob hash. `?version=<id>` serves an older version of the same file (404 for a version of another file). `404` when the item has no stored bytes.
- **Page folder** (a page with subpages): its one `.dpages` package (see "Page folder package" in search-export.md), `Content-Disposition` `Budget.dpages`, exact `Content-Length`, an `ETag` that changes when any page of the folder changes, is added or is removed. `?format` is refused (400).
- **Plain folder:** 400, use the zip.
- With `DRIFT_S3_REDIRECT=1` and S3 storage the answer is a `302` to a pre-signed URL that is valid for 15 minutes (SigV4, signed in `blobs/presign.go`, verified against AWS's documented example).

`POST` exists for the browser: a form post cannot send an `Authorization` header, so a `application/x-www-form-urlencoded` body with `token=<auth token>` signs the request in (the token travels in the body, never the URL). The same applies to the zip.

## `POST /api/download/zip`

Body `{"ids": [...]}` (JSON) or a form with `ids` (repeated or comma separated) and `token`. At most 5,000 ids, all in one workspace (400 otherwise; 404 for a missing or trashed item).

The response is the archive, streamed (nothing is written to disk) and the headers go out before the first file is read:

- Folders are walked through `path`; empty folders are kept; trashed and `hidden` items are left out. Items inside another selected folder are not repeated.
- Native items are included as packages (stored, they are zips already). A page folder, selected or met while walking a folder, is one stored `Name.dpages` entry, never a directory; its subpages are inside it. Files of media types (`image/*`, `video/*`, `audio/*`) and common archives are stored; everything else is deflated.
- Top-level name clashes get `name (2).ext`.
- zip64 is automatic above 4 GB (checked with `unzip -t` by the nightly long test).
- A file whose bytes are missing is listed in `EXPORT-NOTES.txt` inside the archive.
- The archive is named after the item when one is selected, else `Drift-download-<date>.zip`.

Time to first byte on a 10,000-item folder is about 30 ms (budget 300 ms; test in `export/files_test.go`).

## `POST /api/items/copy` (asynchronous above 1,000 items)

Copies of up to 1,000 items answer `200 {items}`. A larger copy answers `202 {"jobId", "total"}` after the same validation, and runs as a `copy` job: the items are inserted in chunks of 500 into hidden staging (trashed, hidden roots that no listing, sync set, counter or search shows), and one last short transaction names the roots in the target, moves them into place and adds their totals to the folders above, so counters change once and a failure purges the staged copy and leaves nothing behind. WebDAV `COPY` of a big tree takes the same path. The copy is not a snapshot: an item edited while the chunks run is copied as it is when its chunk is reached. Files share their blobs (`refCount` +1 per copied version). On completion the target folder is announced through realtime.

## `GET /api/jobs/{id}`

`{id, type, state: pending|running|done|failed, error, done, total, result}`. Members of the job's workspace only, and only for the job types in `UserJobTypes` (`internal/jobs/jobs.go`); any other job is 404. A client may follow:

| Type | Started by | `result` once done |
|---|---|---|
| `copy` | `POST /api/items/copy` above 1,000 items (WebDAV `COPY` stages the same way but in the request, with no job) | `{items: [new root ids]}` |
| `zip_compress` | `POST /api/archive/compress` ([archive-edit.md](archive-edit.md)) | `{items: [the archive], name}` |
| `zip_extract` | `POST /api/items/{id}/extract` ([archive-edit.md](archive-edit.md)) | `{items: [the folder], name, files, skipped}` (`files`, `skipped` left out when 0) |
| `linked_copy` | `POST /api/linked/{workspace}/{name}/copy`, Copy into Drive ([linked.md](linked.md)) | `{copied, skipped, failed: [{path, reason}]}` |

`done`/`total` are in-memory progress of the running job: a `copy` reports every 100 items, the zip jobs and `linked_copy` after every file. A finished job reports `done = total`. A server restart runs an interrupted job again from the start: a `copy` that had already stored its result is not copied twice, `zip_extract` makes a second folder "Name (2)", and `linked_copy` skips the files it already copied.

## `GET|POST /api/workspaces/{id}/export`

The whole workspace as one streamed zip (see [search-export.md](search-export.md)). The `POST` form with `token` is what Settings, Storage uses.

## `POST /api/albums/{id}/download`

Streams the live photos of a manual album as one zip named after the album (`Summer.zip`), in album order, each photo a top-level file (name clashes become `IMG_1 (2).jpg`; trashed photos are left out), media stored and nothing staged on disk. Same form-post token as the zip. Members come from `album_items`, so there is no 5,000-id limit. `400` for a smart album (it has no stored members) or an empty one, `403` for a non-member, `404` for an unknown album. The Photos album header asks "Download 248 photos · 1.2 GB?" before posting.
