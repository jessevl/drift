# Whiteboards API

A whiteboard is an item of type `whiteboard` (extension `.dboard`). Its `doc` is Excalidraw's scene as `{ "elements": {id: element}, "appState": {...}, "files": {fileId: {...}} }`. `doc` is never part of a listing or a realtime payload; it is read with the record API (`GET /api/collections/items/records/{id}?fields=…,doc`) and changed through the element patch.

## `PATCH /api/items/{id}/elements`

Merges changed elements, tombstones and new image files into the board. The contract (per-element merge by `version`, then the lower `versionNonce`) is in [patch-realtime.md](patch-realtime.md).

## `PUT /api/items/{id}/thumbnail`

Sets a whiteboard's preview. The browser renders the board (Excalidraw `exportToBlob`, 600 x 400, light paper, cropped to content with 24 px padding) after the board has been idle and sends the PNG as the request body (`Content-Type: image/png`).

- Whiteboards only; other types get `400`.
- Members only: `401` without a session, `403` for non-members, `404` for an unknown or trashed item.
- The body must be a PNG that decodes, at most 2 MB. A larger body is `413`; anything else (wrong signature, truncated or hostile bytes behind a PNG signature) is `400`.
- The server stores the PNG as a blob, derives the WebP variants `m` (up to 768 px) and `s` (256 px) next to it, and sets `thumbs` to `{"m": "<sha>", "s": "<sha>"}`. Clients read them as `/api/blobs/<sha>?v=m` and `?v=s` like any file thumbnail.
- The blob is referenced through `item_assets`, so it is counted with the board, copied with it, readable by members, and collected once the board points at a newer picture.
- Response: `200 {"thumbs": {"m": "<sha>", "s": "<sha>"}}`. Sending the same picture twice changes nothing.

## Presence

Pointers of the people on a board ride the item presence channel: see [presence.md](presence.md). A board sends `x`, `y` and `tool`; a pointer is drawn only for a peer whose message has a `tool`.

## Packages

Downloading a `.dboard` and uploading it again gives the same scene (covered by `internal/uploads` tests).
