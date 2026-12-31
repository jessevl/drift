# Upload API

Implemented in `backend/internal/uploads` (endpoints, completion path) and `backend/internal/items/uploads.go` (item operations). All endpoints need a signed-in user who is a member of the workspace.

## Resumable uploads: `/api/uploads/` (tus 1.0.0)

tusd v2 mounted at `/api/uploads/`, staging into `<data dir>/tmp/tus`. Send the PocketBase token in `Authorization`. Create an upload with `Upload-Length` (required) and `Upload-Metadata`:

| Key | Meaning |
| --- | --- |
| `workspace` | Workspace id (required) |
| `parent` | Folder id; empty or `root` is the workspace root |
| `name` | File name (required) |
| `conflict` | `suffix` (default, "Name (2).ext"), `replace` (new version of the existing file; native files get the new document), `skip`, or `ask` (answer 409 and store nothing). With `skip` and `ask`, a file that is already there under that name with the same bytes is answered `skipped`; a photo or video may get its date (see below) |
| `filetype` | Ignored: the type is detected from the content, then the extension |
| `modified` | Optional: the file's modified time on the sender's device, Unix milliseconds (see below) |
| `id` | Optional: the id the new item gets (for `replace`, the new version), 15 characters `a-z0-9` chosen by the client (see "Sending again") |

Creation is refused before any byte is sent: 403 not a member, 404 unknown folder, 400 bad conflict mode, 409 name taken (`ask` only), 413 over the quota. A 409 that carries `X-Drift-Status` is an outcome, not a conflict: the file arrived before, or is here already and was skipped; `skip` answers this way only when an `id` was sent. `Location` is relative to the origin. When the last chunk arrives the item is created before the response, which carries `X-Drift-Status` (`created`, `replaced`, `skipped`), `X-Drift-Item`, `X-Drift-Name` (URL-encoded final name), `X-Drift-Type` and, if set, `X-Drift-Warning`. The staged file is deleted, and for 15 minutes a `HEAD` on the upload (from the same user) answers `200` with `Upload-Offset` equal to `Upload-Length` and the same `X-Drift-*` headers, so a client that lost the last response finishes without sending the file again (tus-js-client does this on resume). Files untouched for 7 days are removed by a daily job.

Completion: the file is ingested into the blob store (`blobs.Ingest`), then one transaction creates the item, its `file_versions` row, the blob reference and the counter deltas. `.dpage`, `.dtasks`, `.dboard` packages (or plain JSON) and `.excalidraw` scenes become native items; one that does not validate becomes a plain file with `meta.warning`. A `.dpages` package recreates a **page folder**: the folder `Budget` with its index `Budget.dpage` and all subpages (nested page folders included), assets stored once and referenced by the pages that use them (so `refCount` counts one per page). Ids from the package are kept where they are free, else new ones are made. The name rule applies: the folder occupies `Budget`, `Budget.dpages` and `Budget.dpage` in its folder, so a clash is suffixed ("Budget (2).dpages"), skipped or refused per `conflict`. `replace` on an existing page folder keeps it and its pages: package pages are matched to existing ones by id, then by name, and get the package's document; pages the package lacks go to the trash and new ones are created (names inside are not changed). The result is `type: "folder"`, `name: "Budget.dpages"`. A `.dpages` file that is not a valid package (also a plain JSON file, which only `.dpage` accepts) becomes a plain file with a warning; a `.dpage` file that holds `pages/` does too.

### The `modified` date hint

A new image or video normally gets the upload time as its taken date until the extract job reads a date from the file (EXIF, XMP, QuickTime; [blobs.md](blobs.md)). A date in its name (`IMG-20180816-WA0127.jpg`, `Screenshot 2018-08-16 at 09.30.15.png`) is taken at once, so a big upload does not sit on today while that job works through it. Without one, `modified` lets it start with the device's modified time instead, so an image backed up later still sits on its own day. Metadata inside the file always wins: when extraction finds a date, it replaces the one from the name or the hint. When the name holds only a day and `modified` falls within a day of it, `modified` is kept for its time. The hint carries no time zone, so it is read as a wall clock labelled UTC, like the date of a camera without an offset; the web app therefore sends the time as the device's clock shows it. Unpacking a zip and copying from a linked folder pass the entry's or the file's modified time the same way. A value that is not an integer, lies before 1980-01-01 or is more than a day in the future is ignored (the upload time stays). It applies to new files (not to a new version of an existing file) and is not stored anywhere else.

**Sending a photo again repairs its date.** When a photo or video sits on its upload day and the same file arrives again in its folder under its name with `conflict` `ask` or `skip`, it takes the date in its name, else the `modified` time, and no copy is made. The bytes are compared; a resumable upload with `ask` is refused before it has any, so there the exact size decides and the answer is a 409 with `X-Drift-Status: skipped`. A photo with any other date is left alone.

### Sending again

A client that loses the connection cannot know whether its last request arrived. With an `id` it need not know: it sends the same file with the same `id` again, and when an item or version with that id exists, uploaded to this workspace by this user, the answer is that item (`created` or `replaced`) and nothing is stored twice. An `id` that is malformed or taken by anything else is ignored and the server picks one. A `.dpages` package keeps the ids inside it and ignores the field.

## `POST /api/uploads/batch`

`multipart/form-data` for small files: fields `workspace`, `parent`, `conflict` first, then any number of file parts. At most 50 files and 32 MB per request (413 above 32 MB, extra files fail with 400). Response `200`: `{"results": [{"name", "status": "created|replaced|skipped|error", "item", "type", "warning", "error", "code"}]}`, one per file in order; `code` is the HTTP status of a failure (409 name taken in `ask` mode, 413 quota, 400 invalid name).

An optional field **`modified`** (same meaning and limits as the tus key) placed before a file part applies to that file only; a later `modified` before the next file applies to it. **`id`** works the same way.

The batch also takes an optional field **`ifVersion`** (before the files): with `conflict=replace` on a plain file, the upload fails with `409` (`error` "...was changed since you opened it") and stores nothing when the file's current version id is not `ifVersion`. The text editor sends the version it opened; "Overwrite" sends none. A replace is logged as `versioned` activity.

## `POST /api/uploads/known`

Tells which files are in a folder already, so sending a library again costs no upload. Body `{"workspace", "parent", "files": [{"name", "size", "modified"?, "sha256"?}]}` with 1 to 500 files. Response `200`: `{"files": [{"state", "item"?, "name"?}]}` in the same order:

| `state` | Meaning |
| --- | --- |
| `new` | Nothing has this name |
| `taken` | Something else has it |
| `maybe` | A file with this name and size is there: ask again with `sha256` to know |
| `same` | This very file is there. A photo or video that sits on its upload day takes the date in its name, else `modified` |

A photo or video of 256 MB or more is `same` by its name and exact size alone, because a browser cannot hash it without loading it whole. The endpoint needs a member of the workspace.

## `POST /api/folders/ensure`

Body `{"workspace", "parent", "paths": ["a/b", "a/c"]}`. Creates the missing folders in one transaction (existing live folders match case-insensitively) and returns `{"folders": {"a/b": "<id>", ...}}`. Idempotent; at most 5,000 paths.

## Quota

`DRIFT_DEFAULT_QUOTA_GB` (fractions allowed, default unlimited) limits `workspaces.storageUsed`; a workspace's own `quotaBytes` (superusers only) overrides it. Over the limit: 413 with "Not enough storage: ...".
