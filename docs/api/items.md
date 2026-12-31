# Item API

The contracts of the endpoints implemented in `backend/internal/items`. Clients rely on them.

All endpoints need a signed-in **user** (`Authorization: <token>`). Errors use PocketBase's shape: `{"status": 409, "message": "...", "data": {...}}`.

| Status | Meaning |
| --- | --- |
| 401 | No signed-in user |
| 403 | Not a member of the item's workspace, or a system item |
| 404 | Unknown, trashed (where live is required), or unreachable id |
| 400 | Invalid request: bad name, cycle, wrong type, bad parameter |
| 409 | Name clash (`data.conflicts` lists the names), or a folder that is not empty |

## Item shape

Listings and endpoint responses use this shape. It never contains `doc` or `docText`.

```json
{
  "id": "k3j9x0q2m1a7b4c", "workspace": "…", "created": "2026-10-09 10:00:00.000Z", "updated": "…",
  "createdBy": "…", "updatedBy": "…", "lastEditedBy": "…",
  "type": "folder | page | tasks | whiteboard | base | smart | album | file",
  "parent": "folder id, or '' for the workspace root", "name": "Budget.dpage", "path": "/a/b/",
  "order": 0, "icon": "", "color": "", "cover": null, "tags": null,
  "excerpt": "", "previewStructured": null,
  "index": "id of the index page (page folders), else ''",
  "size": 0, "mime": "", "currentVersion": "", "meta": null, "takenAt": "", "thumbHash": "", "thumbs": null, "url": "",
  "nativeCount": 0, "lazyCount": 0, "childCount": 0, "hidden": false, "system": "pages | tasks | whiteboards | bases | journal | inbox | ''",
  "dailyNoteDate": ""
}
```

- `lastEditedBy` is the user who last changed the content or name, `''` when nobody is recorded; see [presence.md](presence.md#lasteditedby).
- `path` is the ids of the ancestor folders: `/a/b/` for an item in folder `b` inside `a`, `/` at the root. Read-only.
- `size` is bytes: the file size, the document length for native items, the subtree total for folders.
- `nativeCount` (native items in a folder's subtree), `lazyCount` (direct children that are files, or folders without native items) and `childCount` (live, visible direct children of any kind) are meaningful for folders only. The workspace root has no item row: its `childCount` is `rootCount` on the workspace record. Clients cannot set any of them.

## Creating and updating: the record API

Items are created and updated with PocketBase's record API (`/api/collections/items/records`), which the sync engine uses for native items.

- **Create** `POST` `{workspace, parent, name, type, doc?, …}`. `parent` is a live folder id of the same workspace or `''`. The name is normalised (see below) and a taken name gets a numeric suffix (`Budget (2).dpage`). Native types get their extension appended. `createdBy`/`updatedBy`/`lastEditedBy` are set by the server.
- **Update** `PATCH` `{name?, doc?, icon?, color?, cover?, tags?, order?, viewSettings?, …}`. Renaming a taken name is a **409**. `type`, `workspace` and `parent` cannot change (`parent` changes through `move`). A trashed item cannot be updated.
- **Server-managed fields are rejected with 400 when a client sends them:** `path, size, nativeCount, lazyCount, currentVersion, deleted, deletedRoot, system, thumbs, thumbHash, meta, docText, excerpt, previewStructured, index`. `docText`, `excerpt`, `previewStructured` and (for native types) `size` are derived from `doc` on every save.
- **Delete** through the record API is not allowed (403). Use the endpoints below.
- Renaming a page folder renames its index page and the other way round; a clash on the counterpart fails the rename with 409.
- System items (`system != ''`) cannot be renamed (403).

**Name rules:** trimmed; at most 255 bytes; no `/`, `\`, control characters, `.` or `..`; native types end in their extension (`.dpage`, `.dtasks`, `.dboard`, appended or case-fixed). Name uniqueness per folder ignores case the Unicode way: names are compared by `items.nameKey`, the name in NFC with full case folding (`Straße` and `STRASSE`, `İstanbul` and `i̇stanbul`, a composed and a decomposed `é` are one name). The server writes the key; clients never send it.

**Tasks** (`/api/collections/tasks/records`): `list` must be a live `.dtasks` item of the task's workspace (400 otherwise). Moving a task to another list is an update of `list`. Tasks of a trashed list stay in the table; views must join `items` on `deleted = ''`.

Task times: `dueTime` is minutes after midnight on `dueDate` (an integer 0 to 1439, `null` for no time; midnight is `0`) and `durationMinutes` the planned length (an integer 0 to 1440, `0` for none). `dueTime` is a JSON field so `null` and midnight differ. Out-of-range or non-integer values return 400; a `dueTime` on a task with no `dueDate` is dropped (clearing the day clears the time, the length stays). The task activity text shows the time with the date ("2026-10-19 10:00"). Downloads and `.dtasks` uploads carry both fields in `doc.json`'s `tasks`.

## `GET /api/folders/{id}/children`

Children of a folder. `{id}` is a folder id, or `root` together with `?workspace=<id>`.

| Query | Default | Meaning |
| --- | --- | --- |
| `sort` | `name` | `name`, `updated`, `created`, `kind` (item type, then name) or `size` |
| `dir` | `asc` | `asc` or `desc` |
| `folders` | `first` | `first` lists plain folders before everything else; `mixed` lists them among the other items in the sort order |
| `limit` | 200 | 1 to 500 (larger values are clamped) |
| `cursor` | | The `nextCursor` of the previous page; opaque |
| `types` | all | Comma-separated listed types (below) |
| `ext` | | Comma-separated extensions, with or without the dot (`pdf,.jpg,.dpages`); case is ignored |
| `kinds` | | Comma-separated glyph kinds: `folder`, `page`, `tasks`, `whiteboard`, `base`, `smart`, `album`, `pdf`, `image`, `video`, `audio`, `document`, `slides`, `text`, `sheet`, `archive`, `code`, `shortcut`, `other` |
| `by` | | Comma-separated user ids; items last changed by one of them |
| `modified` | | `today`, `week`, `month` or `year`: updated within that long before now |
| `tags` | | Comma-separated tags; items that have at least one |
| `view` | `cards` | The view mode the rows are for: `table` and `list` (compact), `grid` (tiles), `cards` and `board` (full) |

`name` order lists folders first (case-insensitive name, then id; `desc` reverses the names but keeps folders first). The other orders (`updated`, `created`, `kind`, `size`) also list folders first, with the key and then the id as tiebreaker; with `folders=mixed` every order is one sequence. The cursor of a mixed listing is the last row's key, so it works on the same indexes as the two-phase listing (the server reads both index ranges and merges them). Trashed and hidden items are never listed.

**Page folders.** The drive never lists subpages, and a page folder is one page. Every filter sees it that way: `types=page` and `kinds=page` match it (`types=folder` does not), and an extension filter compares the extension the row is shown with, `.dpages` while the folder holds more than its index (`nativeCount > 1`) and `.dpage` otherwise. The row itself is still the folder (`type: "folder"`, `index` set, `name` without extension); the client adds the extension. Filters combine with AND; the values inside one filter with OR.

**Shapes.** A listing sends only what its view shows; the other fields are present but empty (`""`, `null`, `0`):

| `view` | Shape | Empty fields |
| --- | --- | --- |
| `table`, `list` | `compact` | `cover`, `excerpt`, `previewStructured`, `meta`, `thumbHash`, `thumbs` |
| `grid` | `tiles` | `cover`, `excerpt`, `previewStructured` |
| `cards`, `board` | `full` | none |

The client asks for `view=grid` for its table (rows carry a thumbnail) and grid, `view=list` for the list, and `view=cards` for cards, the board and the visual mode (page tiles show their text).

**Validator.** The response carries `ETag` (and `Cache-Control: private, no-cache`). Send it back in `If-None-Match` and an unchanged listing answers `304` without reading the page. The tag covers the request (sort, filters, shape, cursor, limit), the folder's `updated` and counters (which move whenever a child is added, removed, moved, trashed or restored), the newest `updated` among its children (renames, colors, tags) and a counter that thumbnail and extraction jobs bump when they change listed fields. Membership is checked before the tag is compared, so a `304` never reaches an outsider.

Response `200`: `{"items": [Item…], "nextCursor": "…" | null}`. Pages never repeat or skip rows, and there is no total count.

## `GET /api/folders/{id}/counts`

The numbers on the tab pills: the live, visible children of the folder that pass the filters (`ext`, `kinds`, `by`, `modified`, `tags`; `types` is ignored, a pill never counts itself), by listed type. Same `id` and `workspace` rules as the listing. Response `200`: `{"all": 12, "folder": 3, "page": 4, "tasks": 1, "file": 4}`, with only the types that occur. A page folder counts as a page; its subpages are not counted.

## `GET /api/media`

Every media endpoint (timeline, summary, places, map) lists only photos inside the workspace's Photos folders, see [photos-folders.md](photos-folders.md).

Photos and videos of a workspace, newest capture first. Query:

| Parameter | Meaning |
| --- | --- |
| `workspace` | Required. |
| `kind` | `photo` or `video`; both when absent. |
| `limit` | Default 120, at most 500. |
| `cursor` | Continue after a cursor (opaque). |
| `dir` | `older` (default) or `newer`. `newer` needs a `cursor`; its page is returned **newest first** like every other page, so a client prepends it without reversing. |
| `at` | `YYYY-MM` or `YYYY-MM-DD`, instead of a cursor: start at the newest photo at or before the end of that month or day (UTC). Not with `dir=newer`. |
| `starred=1` | Only the caller's favourites (`user_item_state.starred`). Keyset-paged like the timeline (the user's starred ids from `idx_uis_starred` filter the media index), with no cap. |
| `screenshot=1` | Only photos with `meta.screenshot = true` (served by `idx_items_screens`). Not with `kind=video`. |
| `places=1` | Only photos and videos with a GPS position (`lat != 0 OR lon != 0`, see [memories.md](memories.md)). |
| `nolocation=1` | Only files without a GPS position (`lat = 0 AND lon = 0`); the client sends `kind=photo` with it. Not with `places=1` (`400`). `GET /api/media/summary` counts its months as the month counters minus the located photos, so no query scans the photos that have none; `bytes` and `videos` are left out, as for `places=1`. |
| `person=<id>` | Only photos with a face of that person (People, see [people.md](people.md)); also accepted by the summary. |

Response `200`: `{"items": [Item (tiles shape)…], "nextCursor": …, "prevCursor": …}`, ordered by `takenLocal` (the local capture time: the EXIF, XMP or container date plus the offset where the photo was taken, else the date in the file's name, the uploader's `modified` hint or the upload time), then id; each tile carries `takenLocal`. `nextCursor` continues toward older photos; `prevCursor` toward newer ones and is set for an `at` page (and a `newer` page) when there are newer photos. Served by `idx_items_media_local` in both directions. Day and month boundaries (`at`, the summary months) are the photographer's local ones, so a photo taken at 00:30+01:00 sits under its own day. A photo whose offset is unknown is placed by its wall clock.

`meta.screenshot` is written by the extraction job (and by the `media-screenshots` backfill for older photos): a file name that starts with `Screenshot`, `Screen Shot`, `Schermafbeelding`, `Bildschirmfoto`, `Capture d'écran` or `Captura de pantalla` (any case), or a PNG without an EXIF `Make`. `meta.width` and `meta.height` are the upright size (after EXIF orientation).

`GET /api/media/places` (place names grouped by day or month) and `GET /api/places/search` are in [memories.md](memories.md).

## `GET /api/media/geo`

The photos of the map (`/drive/photos/map`). Query:

| Parameter | Meaning |
| --- | --- |
| `workspace` | Required. |
| `bbox` | `minLon,minLat,maxLon,maxLat` of the viewport; all of the world when absent. A `minLon` above `maxLon`, or longitudes past ±180 (a map panned across the antimeridian), are wrapped: a span of 360° or more is the whole world. |
| `zoom` | Web-map zoom of 512 px tiles, 0 to 22 (the Leaflet client sends its own zoom minus one). Sets the cell size: 60 screen pixels, `60 × 360 / (512 × 2^zoom)` degrees wide and that times `cos(latitude of the viewport)` tall, on a grid anchored at (-180°, -90°), so a cell never straddles the antimeridian. |
| `from`, `to` | Local capture dates `YYYY-MM-DD` (`takenLocal`): `from` inclusive, `to` exclusive. The year chips and a trip's days. |
| `starred=1`, `kind=photo\|video`, `screenshot=1` | As in `GET /api/media`. |
| `place` | A key of the Places list: `PT`, `PT\|11`, `PT\|11\|2267057` (country, then admin-1, then GeoNames city id), matched against `meta.place`. |
| `album` | Only the photos of an album: a manual one by its membership rows, a smart one by the first 1,000 photos its rules match for the caller. `404` for an unknown, trashed or foreign album. |
| `list=1`, `limit` | The cell sheet (below). `limit` default 300, at most 1,000. |

Response `200` without `list`: `{"clusters": [{"key", "lat", "lon", "count", "place", "cover": Item (tiles shape), "box": [minLon, minLat, maxLon, maxLat]}], "points": [], "total"}`. A cluster is one cell: `count` photos, the mean position, a `cover` that is the latest favourite of the caller in the cell, else the latest photo, `place` (the cover's label in the viewer's language, "Sintra, Portugal") and the cell's `box`. At most 3,000 clusters. Above zoom 16 `clusters` is empty and `points` holds the photos themselves, newest first, at most 2,000: `[{"lat", "lon", "item": Item (tiles shape)}]`.

With `list=1`: `{"items": [Item (tiles shape)…], "count", "from", "to", "place"}`, the photos of the box (and filters) newest first, their number, the oldest and newest local capture time and the place name most of them carry.

One range scan of `idx_items_gps` (workspace, lat, lon; partial on "has a position") with `GROUP BY` the cell indexes; the plan test `TestGeoQueriesAreServedFromTheGPSIndex` asserts the index and no table scan, and the budget is 150 ms at 1M items (`make bench`). `Cache-Control: private, no-cache`, `Vary: Accept-Language`. `400` for a bad `bbox`, `zoom`, date, `kind` or `place`.

## `GET /api/media/geo/places`

The Places list: `{"places": [{"key", "label", "count", "box", "children": […]}], "unplaced": 2914}`: countries, each with its regions, each with its cities, most photos first, from the stored place ids (so they are labelled in the viewer's language and a photo 3 km and one 9 km from the same city count together). `box` is the extent of the photos. `unplaced` is the photos without a position (all photos from the month counters minus the geotagged ones from `idx_items_gps`). Takes the same filters as `/api/media/geo`.

## `PATCH /api/media/location`

Body `{"workspace", "ids": [..], "lat", "lon"}` (1 to 1,000 photos or videos). Sets the position by hand: writes `lat` and `lon`, `meta.geoSource = "manual"` and `meta.geo = 1` (the metadata backfills skip it), names the place from the geocoder (`meta.place`) and bumps `updated`; the file is not touched. A later metadata read of the file (a new version, a re-extraction) keeps a manual position and its place. `lat` is within ±90, `lon` within ±180 and (0, 0) is refused (it means "no position" in the table). `404` when an id is not a live file of the workspace, `400` for a non-media file. One transaction. Response `200`: `{"updated": n, "place": "Lisbon, Portugal"}`.

## `GET /api/media/summary`

Months with photo counts, newest first, for the Photos scrubber and the Years and Months zoom levels. Query `workspace`, `kind`, `starred`, `screenshot` (as above) and `months=2026-10,2026-09` (the months to attach a `cover` to). Response `200`: `{"months": [{"month": "2026-10", "count": 412, "cover": Item (tiles shape)}], "total": 8728, "bytes": 51539607552, "videos": 820}`; `bytes` is the total size of the counted files and `videos` how many of `total` are videos (both read from the counters; omitted when 0 and for the favourites and places filters); `cover` is the newest photo of the month and is present only for the months asked for. Counts and covers are read from the per-month counters (`media_months`), which are kept by deltas on every write, so the answer takes a fraction of a millisecond whatever the number of photos (the favourites filter reads the user's starred rows). The answer is cached in memory per request and workspace and carries an `ETag`; a request with a matching `If-None-Match` is answered `304` without touching the database. The cache is dropped by uploads, edits, trashing, restoring, moves, finished thumbnail, date or screenshot jobs, and by starring.

## `GET /api/media/pending`

Query `workspace`. Response `200`: `{"thumbnails": 1240}`, how many files of the workspace still wait for their thumbnail. Photos shows it after a big upload and asks again while it is not 0. Never cached.

## `GET /api/duplicates`

Look-alike files in three kinds. Query `workspace`, `kind` (`identical`, the default, `same` or `similar`), `limit` (groups per page, default 25, at most 100) and `cursor`.

`identical`: live files with identical content, grouped by blob, the largest files first. Response `200`: `{"groups": [{"blob", "sha256", "size", "count", "suggested", "items": [Item…]}], "nextCursor": …}`; `items` holds the first six files of a group (always including `suggested`, the copy that is a favorite or in albums, else the earliest upload). `?blob=<blob id>` returns that one group with up to 1,000 items.

`same` and `similar` only look at photos in the Photos folders; `same` (re-encoded, resized or converted copies of one picture: perceptual hash within 4 bits and the same aspect ratio within 1%) and `similar` (shots of one moment: within 10 bits, taken within 60 seconds of each other in local time, the same camera when both have one): groups are computed on request from `items.phash` and the band table `media_phash`, newest first, and never stored. Response `200`: `{"groups": [{"id", "kind", "suggested", "count", "bytes", "items": [Item (tiles shape)…], "facts": [{"pixels", "favorite", "albums", "date", "gps"}…]}], "nextCursor": …}`. `id` is the newest member; `facts` follow `items`; `bytes` is what trashing everything but `suggested` frees (a file sharing the kept copy's bytes frees nothing). A group needs two different stored files. `suggested` is chosen by pixels, then format (HEIC and camera raw above JPEG and PNG above WebP and the rest), then a capture date and GPS, then favorite or in an album, then the earliest upload. A request looks at up to 20,000 photos; a short page then still carries a `nextCursor`. Only photos and videos the analyze job has hashed take part. A video is hashed from the poster frame the browser made for it (`PUT /api/items/{id}/thumbnail`; the server never decodes video), matches only other videos, and for `same` its length must be within 0.5 s of the other's.

## `GET /api/duplicates/summary`

`?workspace=`. Response `200`: `{"identical": {"groups", "bytes"}, "same": {…}, "similar": {…}, "capped": false}`: the counts on the three tabs and the bytes keeping the suggested copies frees (0 for identical files, which share one stored copy). Each kind is counted up to 2,000 groups; `capped` is true when more exist.

## `GET /api/duplicates/count`

`?workspace=`. Response `200`: `{"groups": <number or null>, "capped": false}`: the figure on the Duplicates row of the Photos pane (identical, same photo and similar groups together). It is cached per workspace for 10 minutes; a stale figure is served while one background run refreshes it, a keep or dismiss marks it stale, and the very first request answers `"groups": null` at once and starts the count (nothing waits on a scan).

## `POST /api/duplicates/keep`

Body `{"item": "<file id>", "others": ["<file id>", …]}`. Without `others`, moves every other live file with the same content to the trash. With `others` (the rest of a same-photo or similar group; every file must be a live file of the item's workspace, else 400), moves those. Either way the favorite flags and album places of the trashed files move to the kept file first (in an album that holds both, the kept file's own place stays), then the files go to the trash in one request. Answers `{"trashed": ["<id>", …]}` so the client can offer Undo (restore each; the moved favorites and places stay with the kept file). 400 when the item is not a live file.

## `POST /api/duplicates/dismiss`

Body `{"workspace", "items": ["<id>", …]}` (2 to 60 photos). "Not duplicates": every pair of the photos is stored in `dupe_dismissed` and no longer joins a group. Answers `{"dismissed": <new pairs>}`.

## `GET /api/media/{id}/group`

The live photo or burst an item belongs to. Response `200`: `{"group": "live:<id>" | "burst:<id>" | "", "kind": "live" | "burst" | "", "cover": "<id>", "members": [Item (tiles shape)…]}`; `members` are the live members (up to 500) by capture time, `cover` the one the timeline shows. An item in no group answers an empty `kind` and no members.

## `POST /api/media/{id}/cover`

Shows this frame for its burst on the timeline and folds the others away. `204`. A no-op for a live photo.

## `POST /api/media/{id}/keep-only`

Burst only (400 otherwise): trashes the other frames (favorites and album places move to this frame first) and shows this one. Answers `{"trashed": […]}`; Undo restores the frames, which fold behind it again.

## `GET /api/media/{id}/motion`

The video inside a motion photo (Google, Samsung), as `video/mp4` from the byte range in `meta.motion` (`{offset, length}`), served with `http.ServeContent` over a section of the still's blob, so `Range` works. With S3 storage the server proxies the range. Authorized by the sign-in or by a blob token `?t=` for the still's hash (`POST /api/blobs/tokens`), so a `<video>` element can play it. 404 for a photo without motion.

Live photos and bursts in tiles: the tile shape of a photo that belongs to a group carries `mediaGroup` (`live:<id>` or `burst:<id>`), `groupCount` (the live members of the group) and `timelineHidden`. `GET /api/media` and the summary leave out members with `timelineHidden = 1`: the video of an Apple live photo once its still exists, the frames of a burst behind its cover. Drive still lists every file.

## `POST /api/items/move`

Body `{"ids": ["…"], "target": "<folder id> | root", "conflict": "error" | "suffix"}` (default `error`).

All ids must be live items of one workspace (at most 500), none a system item. The target is a live folder of that workspace or `root`. A folder cannot move into itself or its subfolders, and the ids may not include an item together with one of its parent folders (400). Items already in the target are left alone. With `error`, any name clash fails the whole move with a 409 listing every clash; with `suffix` the moved items are renamed; with `replace` the clashing items of the target go to the trash and the moved items keep their names (the answer lists them in `replaced`, so a client can restore them). `names` (`{id: name}`) gives moved items the name they must have on arrival (Undo). `dryRun: true` moves nothing and answers `{"clashes": [ids of the moved items whose names the target holds]}`. A page folder renamed this way renames its index too. Moving an index page out of its folder turns that folder into a plain folder.

Response `200`: `{"items": [Item…]}` for the given ids, in order.

## `POST /api/items/copy`

Body `{"ids": ["…"], "target": "<folder id> | root"}`. Copies are deep: folders recursively, native documents duplicated, task rows duplicated for `.dtasks` items, a page folder keeps its index. Name clashes in the target are always suffixed. Inline assets referenced by copied documents gain a reference each. Files are copied as new version rows pointing at the same blobs (no bytes move; reference counts go up). More than 1,000 items run as a background `copy` job and answer `202 {"jobId", "total"}` (see [downloads.md](downloads.md)).

Response `200`: `{"items": [Item…]}`, the new roots in the order of `ids`.

## `POST /api/items/{id}/nest`

Body `{"ids": ["…"], "conflict": "suffix" | "error", "folderId": "<id>"}` (`conflict` defaults to `suffix`; `folderId` as in promote). Makes the given pages subpages of the page `{id}`: promotes it to a page folder first unless it is one already, then moves the pages into the folder, all in one transaction, so a refused move leaves no empty page folder behind. Response `200`: `{"items": [Item…]}` with the folder, its index and the moved pages.

## `DELETE /api/items/{id}`

Moves the item and its subtree to the trash (one statement; counters drop once). `204`. System items: 403. Deleting an index page turns its folder into a plain folder.

## `POST /api/items/{id}/restore`

Restores a trash root with its subtree to the original folder, or to the workspace root when that folder is gone or trashed. A taken name gets a suffix. Response `200`: `{"item": Item}`. An item deleted together with a parent (not a trash root) is 400: restore the parent.

## `POST /api/items/{id}/promote`

Body `{"conflict": "suffix" | "error", "folderId": "<id>"}` (both optional; conflict defaults to `suffix`). `folderId` lets a client that is offline name the new folder, so it can create items inside it before the server has answered: 15 lowercase letters or digits (PocketBase's id format); a malformed id or one that any item already uses is 400. Without it the server picks the id. Turns the page `X.dpage` into the folder `X/` with `X.dpage` as its index, in one transaction. The page keeps its id. Response `200`: `{"folder": Item, "index": Item}`. 400 for anything but a page that is not already an index.

## `POST /api/items/{id}/demote`

Same body. Converts a page folder that holds only its index back into the page, next to where the folder was; the folder is deleted. Response `200`: `{"item": Item}` (the page). 409 when the folder holds anything else (trashed children do not count), 400 for a plain folder.

## `DELETE /api/trash/{id}`

Permanently deletes one trash root and its subtree (and the task rows of purged lists). `204`. The item must be a trash root (404 otherwise). The space comes free in the background, usually within seconds; see [blobs.md](blobs.md#reference-counts-and-cleanup).

## `DELETE /api/trash?workspace=<id>`

Permanently deletes everything in the workspace's trash. Response `200`: `{"purged": <number of roots>}`. The space comes free as above.

## Automatic purge

A daily job (03:15 server time) purges trash roots deleted more than 30 days ago. Their space comes free the night after.

## See also

The trash listing (`GET /api/trash`, paged, with original location and who deleted it), Recent, Starred and the "opened" marker (`POST /api/items/{id}/state`) are in [home.md](home.md). Realtime events are in [patch-realtime.md](patch-realtime.md), search in [search-export.md](search-export.md), blobs in [blobs.md](blobs.md).
