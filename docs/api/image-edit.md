# Photo editor

Implemented in `backend/internal/imageedit`. All endpoints need a signed-in member of the file's workspace (`403` otherwise) and a live file (`404` otherwise).

The editor is non-destructive and renders in the browser. A save stores the browser's full-size render as a new file version whose `meta` is `{"edit": {"v", "recipe", "base"}}` (plus `renamedFrom` when the save changed the name) and whose `editBase` column is the base version. Opening the editor again reads the base version's pixels and the recipe. Version retention keeps every version that another version names as its `editBase` (see [versions.md](versions.md)); the version list marks edits with `"edited": true`.

## `GET /api/items/{id}/image-edit`

What the editor opens. Answers `200`:

```json
{
  "version": "<current version id>",
  "name": "IMG_4021.HEIC",
  "mime": "image/heic",
  "edit": { "v": 2, "recipe": { "v": 2, "light": { "exposure": 0.35 }, "masks": [], "heal": [] }, "base": "<version id>" },
  "base": { "version": "<version id>", "mime": "image/heic", "size": 2481233, "browser": false }
}
```

`edit` is `null` when the current version is not an edit (or its base is no longer kept); `base` is then the current version. `browser` is true for JPEG, PNG, WebP and GIF, whose original bytes the browser decodes; for HEIC, HEIF, AVIF, TIFF, BMP and camera raws the editor reads the server's decode from the source endpoint. `400` for files that are not a picture the server can decode.

## `GET /api/items/{id}/image-edit/source?version=<version id>`

The pixels of a version of the file (`404` when the version is not one of this file's). Browser formats stream their original bytes with their own type; the others are decoded on the server, upright and at full size (a raw gives its embedded preview), and sent as `image/jpeg` at quality 95. Versions never change, so the answer carries `Cache-Control: private, max-age=31536000, immutable`.

## `POST /api/items/{id}/image-edit`

`multipart/form-data` (at most 200 MB) with:

| Field | Value |
| --- | --- |
| `version` | The current version the editor opened. |
| `base` | The version the recipe applies to (a version of this file). |
| `recipe` | JSON object, at most 192 KB (brush strokes of masks are stored as points), with a whole number `v` of at least 1 (the recipe format version; the editor writes 6 and reads 1 to 5 by migrating them). Stored as it is. |
| `file` | The rendered picture: JPEG, WebP or PNG (sniffed from the bytes). |

The server copies the base original's EXIF into a JPEG (an APP1 segment) or WebP (an `EXIF` chunk; a simple WebP becomes an extended one): the camera, the capture date and offset, the GPS fix and the other Exif tags, with the orientation set to 1 because the render is upright. Maker notes, thumbnails and raw strip data are left behind. PNG is stored as it came. The quota applies to the final size. The version is stored in one transaction that checks `version` and the document editor's lock, like an upload with `ifVersion`; the usual thumbnail and extraction jobs run, so `takenAt`, places and memories follow the edit.

When the stored format's extension differs from the name's (a HEIC, AVIF or raw edit is always saved as JPEG; a browser that cannot encode WebP saves JPEG), the file is renamed to the same stem with `.jpg`, `.webp` or `.png`, with the `" (2)"` suffix when that name is taken; `meta.renamedFrom` keeps the old name, and later saves of the same edit carry it on.

Answers `200 {"version": "<new version id>", "name": "<name after the save>"}`. `409` when the file has another current version or is locked by the document editor; `400` for a missing or invalid recipe, a base that is not a version of the file, or a picture that is not JPEG, WebP or PNG; `413` over the quota.

## `POST /api/items/{id}/image-edit/revert`

Body `{"version": "<current version id the editor opened>"}`. Adds a version that points at the base original's blob (no bytes are copied, no recipe is stored) and gives back the name the edit replaced (`meta.renamedFrom`, with a suffix when it is taken). Answers `200 {"version", "name"}`; `409` when stale or locked; `400` when the current version is not an edit or its original is no longer kept.
