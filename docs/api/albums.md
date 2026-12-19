# Albums

An album (`.dalbum`, type `album`) lists photos that live elsewhere in the workspace; it is a list, not a copy. It lives in the tree like any item (move, rename, star, trash, search by name, share through a folder) and `canAccept` is false. All endpoints need a signed-in workspace member.

## The document

```json
{ "version": 1, "kind": "manual", "sort": "taken" | "added" | "manual", "cover": "<photo id>" }
{ "version": 1, "kind": "smart", "cover": "<photo id>", "rules": { /* a smart-folder rule document with "show": ["photo"] */ } }
```

Validated by the item hook (400 on violation; an empty document becomes an empty manual album). The excerpt is `Album` or `Smart album · <rule sentence>`, which is also how clients tell the kinds apart in a list. A smart album's rules may use every field that applies to photos, including `place` (near a city or point). `syncPolicy` is `full` (the document is small).

## Membership: `album_items`

Server-only collection (`workspace`, `album`, `item`, `order`, `addedBy`, `created`): `UNIQUE (album, item)`, `INDEX (album, order, item)`, `INDEX (workspace, item)`. Never listed, synced or sent in realtime. A trashed photo drops out of the view and returns on restore (its row is kept); purging a photo or an album removes the rows; copying an album copies them (`INSERT ... SELECT`). A manual album's count is read from the index with a cap, so nothing is stored.

## Endpoints

### `GET /api/albums/{id}/items?cursor&limit&sort`

`{"items": [tiles…], "nextCursor": …, "kind": "manual|smart", "album": {id, kind, sort, cover, rules?}}`. `limit` 120 by default, at most 500. Manual `sort`: `manual` and `added` page `(album, order, item)` straight off the index (added newest first); `taken` (newest first) joins and sorts the members of an album up to 5,000 and walks the media index above that. Smart albums are evaluated by the smart-folder engine for the caller (`sort` is the rule document's). `400` for a bad sort or cursor.

### `POST /api/albums/{id}/items`

`{"add": [ids], "remove": [ids], "moveBefore": {"id", "before"}}`, at most 5,000 ids per list, one transaction, idempotent (adding twice does nothing). Ids of other workspaces, of trashed items and of non-media are skipped. Adds append with gaps (1024) in `order`; `moveBefore` puts one member in front of another (an empty `before` moves it to the end) using the middle of its new neighbours, renumbering the album only when two neighbours get squeezed together. Manual albums only (`400` for a smart one). Returns `{added, removed, count}`.

### `POST /api/albums/{id}/cover`

`{"item"}`: must be a member of a manual album (a photo of the workspace for a smart one); written into the album's document.

### `GET /api/albums/for-item?item=`

The live albums that hold a photo, as tiles (`{"albums": […]}`).

### `GET /api/albums/counts?workspace=&ids=`

`{"counts": {"<albumId>": {"count", "capped", "bytes", "videos", "cover"}}}` in one call for the albums list: manual counts are capped at 10,000 (live members), smart counts at 1,000. `bytes` is the size of the current versions of the counted photos and `videos` how many of them are videos (`count` includes them), over the same capped set, so on a capped album both are lower bounds (the UI writes "1,000+ photos · 4.1 GB+"). Trashed members are left out. Nothing is stored: a manual album walks its members on `idx_album_items_unique` joined to their items by primary key; a smart album sums the engine's capped match set. `cover` is a tile: the chosen cover, else the first photo of a manual album or the first match of a smart one. At most 200 albums.

## Packages

`.dalbum` is a `drift/album` v1 package: `manifest.json` and `doc.json`. A manual album's `doc.json` carries `entries: [{sha256, name}]` in order (live photos only); no bytes travel. An upload resolves each entry to a live photo of the workspace with the same content (the oldest one) and creates the `album_items` rows; entries without a match are skipped and named in the upload result (`warning`: "3 of 12 photos are not in this workspace and were left out: a.jpg, b.jpg, c.jpg"; at most five names, then "and N more"), and the stored document never keeps the list. A smart album packages its rules. Public share links to an album are refused (`400`): its photos can be anywhere in the workspace.

## Memories

`POST /api/memories/{id}/save-album` (see [memories.md](memories.md)) makes a smart album from a memory's rules, or with `{"snapshot": true}` a manual album of its photos.
