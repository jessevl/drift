# Preview API

Implemented in `backend/internal/filepreview` (`routes.go`, `archive.go`) with `thumbs.PageWebP` for page images. The bytes of a file come from `GET /api/blobs/<sha>` (see blobs.md); these endpoints give the viewers what that does not.

Every endpoint here takes the item's workspace membership. A page image can also be fetched with a blob token (`?t=`) minted for the file's hash, because `<img>` cannot send `Authorization`.

## `GET /api/items/{id}/source`

The current version of a file. Response `200`:

```json
{ "name": "photo.heic", "version": "<version id>", "sha": "<sha-256>", "mime": "image/heic", "size": 1409, "thumbs": { "s": "<sha>", "m": "<sha>", "l": "<sha>" } }
```

`thumbs` holds the image variants made so far (empty until the thumbnail job ran), so a viewer opened right after an upload can still find the decoded variant of a HEIC. `404` for a missing, trashed or non-file item; `403` for a non-member; `401` without a sign-in. `Cache-Control: private, no-cache`.

## `GET /api/items/{id}/archive`

The entries of a zip file. The server reads the central directory with Range requests on the stored blob (a seekable reader over the blob store, one range per read), so a multi-gigabyte archive lists without being downloaded. Response `200`:

```json
{ "entries": [{ "path": "docs/guide.txt", "size": 5, "dir": false }], "total": 3, "pages": 1, "encrypted": false }
```

`entries` holds at most 10,000 (`total` says how many the archive has); `pages` is the number of image entries (what a comic archive shows); `encrypted` is true when some entry is password protected (its content cannot be shown). `415` when the file is not a zip. `ETag` is the blob hash (`304` on a repeat), `Cache-Control: private, max-age=31536000, immutable`.

## `GET /api/items/{id}/pages/{page}`

The `page`-th image of a zip, as WebP scaled to 1,600 px on the long side. `page` is a 1-based number with an optional `.webp` (`3.webp`; Go's mux cannot put a wildcard before a suffix). Pages are the entries with an image extension (JPEG, PNG, GIF, WebP, AVIF, BMP, TIFF), skipping `__MACOSX/` and dot files, in reading order: names compared case-insensitively with runs of digits as numbers (`page2` before `page10`). The entry is extracted to a temporary file (at most 80 MB uncompressed, whatever the zip claims) and decoded by the same decoders as thumbnails; two pages decode at a time. `404` for a page that does not exist, `415` for one that cannot be decoded, `413` for one over the limit, `401` for a missing or foreign token. Responses carry `Content-Security-Policy: default-src 'none'; sandbox`.

## `GET /api/items/{id}/outline`

A faithful outline (not a render) of a presentation or text document, read in Go from the file's XML (`internal/officeoutline`): it needs no converter or editor. Works for `.pptx`, `.odp` and `.odt` (by file name). Response `200`:

```json
{ "kind": "slides", "total": 12, "truncated": false,
  "slides": [{ "title": "Plan", "text": ["First point"], "notes": "speaker notes", "images": ["ppt/media/image1.png"] }] }
```

```json
{ "kind": "document", "html": "<h1>Heading</h1><p>Text</p>", "truncated": false }
```

- Slides come in presentation order (pptx: `presentation.xml` and its relationships; odp: page order); a slide has its title, paragraphs, speaker notes and the entry paths of its pictures (fetch them with `/entry`). Slide numbers, dates and footers are left out. `slides` holds at most 300; `total` says how many the file has and `truncated` is true when it is more.
- `html` is built from escaped text and a fixed list of tags: `h1`-`h6`, `p`, `ul`/`li`, `table`/`tr`/`td`, `strong`, `em`, `br`, `a` (only `http`, `https` and `mailto` links, with `rel="noopener noreferrer"`) and `img` carrying `data-entry` (an entry path) instead of a source. Notes, tracked changes and scripts never appear. At most 2 MB; `truncated` says it stopped.
- Every XML part is read through a 24 MB limit whatever the zip claims; a slide that is too large or malformed is returned empty. Entry paths that leave the package (`..`, absolute) or name a missing entry are dropped.
- `415` for a file that is not a pptx/odp/odt or not a zip (or a package with no slides), `422` for a damaged document, `403`, `401` and `404` as for the other endpoints. `ETag` is the blob hash, `Cache-Control: private, max-age=31536000, immutable`.

## `GET /api/items/{id}/entry?path=`

One entry of a zip-based file by its exact path (`docs/guide.txt`, `ppt/media/image1.png`): the picture of a slide, a text file or an image inside an archive. The path is only looked up in the central directory; `..`, folders and missing names give `404`. Like the page images it can be fetched with a blob token (`?t=`) because `<img>` cannot send `Authorization`.

Images (PNG, JPEG, GIF, WebP, BMP, SVG) are served as their type, known text extensions as `text/plain; charset=utf-8`, anything else as `application/octet-stream`. Every response carries `Content-Disposition: attachment`, `Content-Security-Policy: default-src 'none'; sandbox` and `X-Content-Type-Options: nosniff`, so an SVG or HTML entry runs nothing. At most 80 MB uncompressed (`413`, checked against the header and again while reading); an encrypted entry is `415`; a file that is not a zip is `415`; no `path` is `400`.

## `GET /api/items/{id}/audio-info`

The tags of an audio file, as the extract job stored them in `meta.audio` (ID3v1/v2, MP4 and Vorbis/FLAC tags, read with `github.com/dhowden/tag`). Nothing is read from the file on request. Response `200`:

```json
{ "title": "Song", "artist": "Band", "album": "Album", "year": 2021, "track": 3 }
```

Keys a file has no value for are left out; the body is `{}` while the job has not run or the file has no tags. The duration is not part of it (the player reads it from the element). Access as for the other endpoints (`403`, `401`, `404`). The cover picture is not served here: the thumbnail job makes it the file's `s`, `m` and `l` variants.

## `PUT /api/items/{id}/thumbnail` for files

The thumbnail upload of whiteboards (see whiteboards.md) also takes **files the server cannot draw**: videos (`video/*`) and 3D models (`.stl`, `.3mf`). The browser renders a PNG (a video frame at 10%, a 512 × 384 view of the model) and sends it with `Content-Type: image/png` (at most 2 MB, decoded and scaled to WebP `s` and `m` like any thumbnail). Rules for files:

- The file's thumbnails are only set when it has none, or has ones the client made earlier (`meta.generated = "client"`); thumbnails the server made win. In that case the call answers `200` with `{"thumbs": {...}, "kept": true}` and changes nothing.
- The record is updated with SQL, so `updated` does not change (a poster is not an edit); `updatedBy` is set. The picture is referenced through `item_assets` so garbage collection keeps it and members can read it; a newer upload moves the reference.
- `400` for a file of another type (a text file) or an image that does not decode, `403`/`401`/`404`/`413` as for whiteboards.

## Thumbnails made from inside files

The `thumbnail` job takes the picture a file carries (no renderer, no external tool): `docProps/thumbnail.jpeg|png` of OOXML and `Thumbnails/thumbnail.png` of OpenDocument files, the thumbnail of a 3MF, the cover of an EPUB (`cover-image` property, `cover` meta or an image called cover), the picture in the tags of an audio file, and the largest-enough JPEG preview of a camera raw (CR2, CR3, NEF, ARW, DNG, ORF, RW2, RAF, PEF, SRW). Files without such a picture get no thumbnail and the type's glyph. The one-time `media-reprocess` job queues the files uploaded before these readers existed, 200 per run.

## `PUT /api/items/{id}/thumbnail?strip=<frames>&duration=<seconds>`

The scrub strip of a video: one WebP, or a JPEG from a browser that cannot encode WebP (Safari; at most 256 KB, `Content-Type: image/webp` or `image/jpeg`) holding `frames` (2 to 32; the browser draws 16) evenly spaced frames side by side, each at most 512 px on its long side (about 160 px, so about 50 KB). The width must be a multiple of the frame count. The server decodes nothing but the image header. It is stored as the `strip` variant (or `strip-jpg` for a JPEG, the other one being removed) of the video's blob (`GET /api/blobs/{sha}?v=strip` serves whichever exists with its own type, swept with the blob) and `meta.strip = {"frames", "duration"}` is patched in without changing `updated`. Only a live video file of a workspace the caller belongs to; `400` otherwise. The browser makes it, one video at a time when idle, the first time a tile of a video without one is shown (together with the poster, when the video has none), and tiles slide one image with `background-position` on hover.
