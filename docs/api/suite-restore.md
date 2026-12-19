# Suite restore

How Yard puts files chosen from a backup straight back into Drift. Managed mode only (`DRIFT_YARD_URL` and `DRIFT_SUITE_SECRET`); standalone, every route here answers `404` as if absent. Related: [suite-accounts.md](suite-accounts.md) (the push key), [../guides/BACKUPS.md](../guides/BACKUPS.md) (the index).

## Authentication and discovery

Every route needs `Authorization: Suite <push key>` (constant-time compare; `401` `Missing or invalid suite key.` without it, with a user token, with the sign-in key or with a malformed header; `404` standalone). They are push routes like `/api/suite/people`: PocketBase's reject-unknown-token check is unbound on them. They are never usable with a user token. Yard's proxy refuses them on public names.

`GET /api/suite/info` (public) answers `"restore": 1` when the routes exist. Offer "Back into Drift" only when it is `>= 1`.

## Order of calls

1. `POST /api/suite/restore/plan` with the chosen rows (at most 1000 per call). Nothing changes.
2. `PUT /api/suite/restore/blob` once for every distinct `blob` of a row whose answer has `need: true`.
3. `POST /api/suite/restore/apply` with the same rows. Nothing needs to be sent again for rows with `need: false`.

Plan again after a PUT if you want to confirm (`need` is then `false`). Apply is safe to repeat: a file restored by a first call answers `same` the second time. A blob sent but not applied within 24 hours is collected, so apply soon after sending; apply refuses a row whose content is gone (`The file's content was not sent.`), and the PUT can be done again.

## The rows

Rows are exactly the rows of the [index](../guides/BACKUPS.md#the-index) (`state kind path blob size modified`), passed through without interpretation; `blob` is Drift's own format (`blobs/<xx>/<sha256>`) and `modified` is the index's RFC 3339 time. `size` is not used (Drift reads the size of the stored bytes). `note` is not sent.

```json
{
  "workspace": "k3m9x2p0qwa8d1z",
  "rows": [
    {"state": "live",  "kind": "file", "path": "Docs/Taxes/2024.pdf", "blob": "blobs/9f/9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08", "size": 48213, "modified": "2024-03-02T10:14:09Z"},
    {"state": "trash", "kind": "file", "path": "Photos/IMG_0042.jpg", "blob": "blobs/2c/2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae", "size": 3120441, "modified": "2023-07-14T09:30:15Z"}
  ]
}
```

A row is refused (a per-row answer, not an HTTP error) when:

| Row | `reason` |
| --- | --- |
| `state` is `version` | `Older versions are not restored one by one yet. Restore the current file, or copy this version to a folder instead.` |
| `kind` is `native` | `Pages, task lists, whiteboards, bases and albums come back only with a restore of all of Drift.` |
| `kind` is `dir` | `Folders come back with the files in them; there is nothing to restore for a folder by itself.` |
| another `state` or `kind` | `This row has a state Drift does not know.` / `This row has a kind Drift does not know.` |
| `blob` is not exactly `blobs/<2 lower-case hex>/<64 lower-case hex>` with the two characters equal to the hash's start | `This row does not name the file's content in a form Drift knows.` |
| `path` is empty, over 4096 bytes, or deeper than 64 folders | `This path is empty or too long for Drift.` / `This path is nested deeper than Drift allows.` |
| a part of `path` is not a name Drift allows exactly as written: empty (`a//b`, leading or trailing `/`), `.`, `..`, padded with spaces, over 255 bytes, invalid UTF-8, or holding `\` or a control character (NUL, TAB, ...) | `Drift does not allow the name "..." (empty, too long, or it holds a slash, a backslash or a control character).` |
| a folder of the path is a file now | `A file called "X" is where the folder of this path would go.` |
| a folder of the path is a page folder now | `"X" is a page folder now; files cannot be restored into it.` |
| 100 files with that name are already there | `Too many different files already have this name in that folder.` |

State `trash` rows are restored as normal live files at their path. Folders in the path that Drift no longer has are made new (live).

## `POST /api/suite/restore/plan`

Body `{"workspace": "<id>", "rows": [...]}`, at most 1 MB and 1000 rows. Changes nothing.

`200`:

```json
{"rows": [
  {"fate": "restore", "as": "Docs/Taxes/2024.pdf", "need": true},
  {"fate": "same",    "as": "Docs/Taxes/2023.pdf", "need": false},
  {"fate": "restore", "as": "Docs/Report (2).pdf", "need": false},
  {"fate": "refused", "need": false, "reason": "Pages, task lists, whiteboards, bases and albums come back only with a restore of all of Drift."}
]}
```

One answer per row, in order. `fate`: `restore` (a new file will be created), `same` (a live file with that path, or with a ` (2)`-style variant of it, has the same content: nothing to do) or `refused` (with `reason`; no `as`). `as` is the path the file gets: the original, or with ` (2)` (` (3)`, ...) before the extension when a different file has that name now. `need` is `true` when that workspace does not hold the bytes of that blob (bytes another workspace holds do not count), so Yard must PUT them; Drift stores one copy. A PUT is refused with `413` when the file is larger than the free disk space less 256 MB. The plan describes the workspace as it is now: rows of one call do not see each other (two rows with the same path both show the original name; apply gives the second its suffix), and `as` of apply is the final word.

## `PUT /api/suite/restore/blob?workspace=<id>&blob=<the row's blob value>`

Query values are URL-encoded (`blob=blobs%2F9f%2F9f86...`). The body is the file's bytes, streamed: no size cap beyond the workspace's quota, nothing kept in memory. Drift computes the SHA-256 while it reads and keeps the blob only when it equals the hash in `blob`.

| Status | When |
| --- | --- |
| `200` `{"ok": true}` | Stored, or already held (nothing stored twice; the bytes are still checked against the hash) |
| `400` | `workspace` or `blob` missing or malformed |
| `401` / `404` | no key / standalone |
| `404` | the workspace is gone (message below) |
| `413` | over the workspace's quota: `Not enough storage: this upload needs 1.5 GB, and 200.0 MB of 4.0 GB is free.` (the status and message of uploads; checked up front from `Content-Length`, else while reading) |
| `422` | the bytes do not hash to the blob named; nothing is kept |

A blob a workspace already counts adds nothing to its quota.

## `POST /api/suite/restore/apply`

The same body as plan. For each row with fate `restore` it makes the missing folders and creates the file in its original folder from the stored blob, as a finished upload does: version row, size counters, thumbnails, text extraction and photo analysis jobs, search and realtime. `modified` becomes the taken date of a photo or video that has none of its own (the `modified` upload hint). Nothing existing is ever replaced or changed.

`200`:

```json
{"rows": [
  {"result": "restored", "as": "Docs/Taxes/2024.pdf"},
  {"result": "same",     "as": "Docs/Taxes/2023.pdf"},
  {"result": "refused",  "reason": "The file's content was not sent."}
]}
```

`result` is `restored`, `same` or `refused`; `as` is the path the file has now. Refusals include everything above, `The file's content was not sent.` (a missing PUT; no item and no folder is made), the quota message of uploads when Drift holds the bytes only for another workspace and this one has no room, and `Drift could not restore this file just now. Try again.` for a server failure of that row (it was rolled back; the other rows go on). One transaction per row. The items' creator is the workspace's owner. The answer is `200` even when every row is refused.

## Errors of all three routes

| Status | When |
| --- | --- |
| `400` | The body is not JSON, is over 1 MB, lacks `workspace` or `rows`, or has more than 1000 rows (`At most 1000 rows per call.`) |
| `401` | No or wrong push key |
| `404` | Standalone, or the workspace is not in Drift: `This workspace is no longer in Drift. Copy the files to a folder instead.` |
| `413`, `422` | The blob route only, above |

Errors use PocketBase's shape `{"status", "message", "data"}`.
