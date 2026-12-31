# Blob API

Content-addressed storage for inline assets and uploaded files. Implemented in `backend/internal/blobs`.

Bytes are stored once per SHA-256 under `blobs/<sha[0:2]>/<sha>` in PocketBase's storage (local disk or S3). Every workspace has its own `blobs` row per hash, which carries the quota and the reference count. A user can read a blob only as a member of a workspace that has an item referencing it (an inline asset in a document, or a file version); knowing a hash is not enough.

## `POST /api/blobs`

Uploads an inline asset. `multipart/form-data` with the `workspace` field **first**, then a `file` part (the order lets the file stream to disk without buffering). Up to 100 MB (413 above that). The caller must be a member of the workspace.

Response `200`: `{"sha": "<hex>", "size": 12345, "mime": "image/png"}`. The part's `Content-Type` is used as the type; a missing one is sniffed.

The new blob has no references yet. It becomes readable when a saved document references it as `asset:<sha>`, and is garbage-collected after 24 hours if nothing does. Uploading the same bytes again is free and restarts that grace period.

A document may reference a hash **before** the bytes arrive (offline clients). The server then keeps an empty placeholder row for it (size 0, nothing in storage, nothing counted against the quota); the later upload fills it in. Downloading a placeholder is a 404.

## `POST /api/blobs/tokens`

Body `{"hashes": ["<sha>", ...]}` (1 to 200 hashes). Response `200`: `{"tokens": {"<sha>": "<token>"}, "expires": "<RFC 3339>"}`.

Only hashes the caller can read get a token; the others are left out (unknown and forbidden look the same). A token is bound to user, hash and expiry (one hour), is signed with a key derived from the users auth-token secret, and is rechecked against the caller's current access on every download. One call covers a whole page of images.

## `POST /api/workspaces/{id}/known`

"Which of these do you already have?" For a backup client that asks before it uploads. Needs a member of the workspace (403 otherwise). Body `{"hashes": ["<sha256 hex>", ...]}`: at most 1,000 hashes, each 64 lowercase hex characters (`400` for more, for a malformed entry, or for a body without `hashes`; an empty list is fine). Response `200`: `{"known": ["<sha256 hex>", ...]}`, the hashes that are the **current version** of at least one item of this workspace. Trashed items count, so a photo deleted in Drift is not uploaded again while it sits in the trash; a purged item, an old version of a file, and bytes that only another workspace holds do not count. The answer holds hashes only: no ids, names or paths, and nothing from another workspace. It is one indexed query (`idx_blobs_workspace_sha`, `idx_file_versions_blob`, the items primary key); a query-plan test asserts it. Uploading a known hash again still stores a second item, so the client should skip it.

## `GET /api/blobs/{sha}`

Query:

| Parameter | Meaning |
| --- | --- |
| `t` | A token from `POST /api/blobs/tokens`. Without `t`, an `Authorization` header with a user token works too. |
| `v` | `s`, `m` or `l`: the 256, 768 or 1600 px WebP variant. Falls back to the original, and says so in `X-Drift-Variant: original`. The header is the variant name when it was served. |
| `name` | File name for `Content-Disposition` (default: the hash). |
| `download=1` | Force `attachment`. |

| Status | Meaning |
| --- | --- |
| 200 / 206 / 304 | The bytes. Range requests are supported; `ETag` is the hash, so conditional requests give 304. |
| 401 | No credentials, an invalid or expired token, or a token for another hash. |
| 403 | Authenticated but not allowed to read this blob. |
| 404 | Not a hash, or a placeholder whose bytes have not been uploaded. |

Headers: `Cache-Control: private, max-age=31536000, immutable`, the stored `Content-Type` (`image/webp` for variants), `Content-Disposition` (images, video, audio, PDF and plain text inline; everything else, and always SVG and HTML, as attachment; names are sanitised), and a `Content-Security-Policy` that sandboxes the response so an uploaded file can never run scripts.

## Thumbnails

Uploads of images and PDFs queue a `thumbnail` job (one at a time, low priority). It produces `s`, `m`, `l` WebP variants stored at derived keys (`thumbs/<sha[0:2]>/<sha>/<size>.webp`, so they live and die with the source blob and need no table), and writes the items whose current version is that blob:

- `items.thumbs`: `{"s": "<sha>", "m": "<sha>", "l": "<sha>"}`: for each size that exists, the hash to request with `?v=<size>`.
- `items.thumbHash`: a base64 ThumbHash (about 30 bytes) for a blurred placeholder.

The pixel size of the image joins `items.meta` as `width` and `height`. `items.updated` is not changed, so the job tells cached listings instead: the folder's listing validator changes and a `folders/<id>` event is sent (see [items.md](items.md), "Validator"). A failed thumbnail is recorded on the job (`jobs.error`, retried three times with backoff) and never affects a request. Everything runs in Go, one job at a time: JPEG, PNG, GIF, BMP and TIFF through the standard library and `golang.org/x/image`; WebP, HEIC and AVIF through WebAssembly decoders; the first page of a PDF through PDFium in WebAssembly. Images over 120 megapixels (read from the header) and PDFs that do not open (encrypted, broken) get no thumbnail. Videos and SVGs never get one. JPEG EXIF orientation is applied.

An image or PDF that cannot be drawn gets `meta.noThumb` with the version of the pipeline that gave up on it. When a server with a newer pipeline starts, images and PDFs without a thumbnail are queued once more, except those the current version has given up on. `GET /api/media/pending` ([items.md](items.md)) tells how many are still queued.

## Extraction

Every new blob and every new file version queues an `extract` job (one at a time, low priority) for text, Markdown, CSV, TSV, YAML, JSON, DOCX, PDF, image and video types. It writes the items whose current version is the blob, and never changes `updated`:

- **Text** goes to `items.docText` (cut at 10,000,000 bytes, the field maximum) and its first 200 characters to `items.excerpt`, so full-text search finds files by their content. Plain text, Markdown and CSV are read directly (a file that is mostly control characters is not text); DOCX is the text of `word/document.xml`, paragraphs on their own lines; PDF is the text of the first 50 pages through PDFium (the renderer's instance, no external tool). Damaged or encrypted files end the job without retries and leave the fields empty.
- **Dates:** `items.takenAt` is the EXIF `DateTimeOriginal` (then `DateTimeDigitized`, then `DateTime`) of an image, else the date in its XMP packet (`exif:DateTimeOriginal`, `photoshop:DateCreated`, `xmp:CreateDate`). Its UTC offset is `items.takenOffset` (minutes east of UTC, NULL when unknown): the matching `OffsetTime*` tag, else the offset implied by `GPSDateStamp` + `GPSTimeStamp` (UTC) against the camera clock, rounded to 15 minutes; with an offset `takenAt` is true UTC, without one it is the wall clock labelled UTC. `items.takenLocal` (generated: `takenAt` + offset) is the local capture time that day headers, month groups, albums and memories use. A QuickTime movie's `com.apple.quicktime.creationdate` (instant and offset) beats the `mvhd` time; the `mvhd` time stays the UTC fallback. Images are read from the first megabyte of JPEG, TIFF, HEIC, AVIF, WebP or PNG; the one-time `media-tz` job learns the offset of files extracted before it existed (header bytes only; photos move to their local month by deltas on the month counters). A file without a date inside (screenshots, and pictures from chat apps, which strip it) takes the year-first date in its name: `Screenshot 2023-07-14 at 09.30.15.png`, `IMG_20230714_093015.jpg`, `WhatsApp Image 2023-07-14 at 09.30.15.jpeg`, or only the day in `IMG-20230714-WA0012.jpg`, which is noon unless the item's date already falls on that day. Otherwise it keeps the date it was created with: the `modified` hint the uploader sent (the file's modified time on its device; [uploads.md](uploads.md)), or the upload time. The one-time `media-dates` job applies the same rules to photos and videos that sit on their upload day.
- **Position:** `items.lat` and `items.lon` are the GPS position of an image (EXIF GPS IFD) or video (`©xyz` or QuickTime ISO 6709 location), (0, 0) without one, and `meta.place` its offline place name; see [memories.md](memories.md).
- **Meta:** `items.meta` gains `pages` (PDF), `duration` in seconds (video), and for images and videos `geo` (position read) and `place`, merged with what the thumbnail job writes.

A new version of a file clears the text, excerpt and meta of the old one; a job for an older blob never writes onto a newer version.

## Reference counts and cleanup

`blobs.refCount` counts item_assets rows plus file_versions rows. Saving a document rebuilds the item's `item_assets` from the `asset:<sha256>` strings anywhere in it, adjusting counts by the difference, in the same transaction. Copying an item takes new references on the same blobs; purging releases them.

A daily job (03:30) deletes blob rows with `refCount = 0` untouched for more than 24 hours, lowers the workspace's `storageUsed`, and removes the stored bytes and variants when no workspace has a row for the hash. Deleting a workspace queues the same sweep for each of its hashes.

What a person deletes for good (`DELETE /api/trash/{id}` and `DELETE /api/trash`) does not wait for that: the rows it leaves without references count as past their grace period, and a `blob-free` job queued in the same transaction collects them, 500 per run, before thumbnails and other background work. Bytes that arrived in the last 5 minutes stay until those have passed, because an upload of the same content may be about to create its item. Everything else that releases a reference keeps the 24 hours: the 30-day purge of the trash, thinned versions, images taken out of a page.

Storing bytes and removing them take turns per hash, and an item takes its reference only when the blob row still exists, so a file never ends up without its bytes. Bytes that storage refuses to delete are tried again by the sweep job (`gc`).
