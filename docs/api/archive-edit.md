# Compress and extract

Implemented in `backend/internal/archive`. All endpoints need a signed-in workspace member. The photo editor's endpoints are in [image-edit.md](image-edit.md).

## `POST /api/archive/compress`

Body `{"ids": [...]}` (at most 5,000 live items of one workspace). Answers `202 {"job": "<id>"}`. The job writes the same zip the download streams (`export.Selection`: folders as directories, page folders as `.dpages`, media stored) into a staged file and stores it as **`Archive.zip`** next to the first selected item through the upload path (`Archive (2).zip` when the name is taken; quota applies). The result is `{"items": ["<archive id>"], "name": "Archive.zip"}`.

## `POST /api/items/{id}/extract`

Unpacks a zip file (`.zip` name or `application/zip`) into a **new** folder next to it, named after the zip without `.zip` (`Name (2)` when taken; an existing folder is never merged into). Answers `202 {"job", "total"}`; `400` with the reason when the archive breaks a limit or is not a zip. Result: `{"items": ["<folder id>"], "name", "files", "skipped"}` (`skipped` = files that could not be stored, for example an invalid name).

Limits, checked from the central directory before anything is written and again on the bytes read:

| Limit | Value |
| --- | --- |
| Entries | 10,000 |
| Uncompressed size | 10 GB |
| Compression ratio | 1:100 (only above 1 MB, so honest archives of zeros pass) |
| Paths | Absolute paths, drive letters, NUL bytes and `..` segments reject the whole archive |

`__MACOSX/`, `.DS_Store`, `._*` and symbolic links are left out. Files go through the upload path, so a `.dpage` inside a zip becomes a native page. The job does not retry; a failure part-way leaves what was already stored, and a restart during a run extracts again into `Name (2)`.

Both jobs are followed with `GET /api/jobs/{id}` (`done` / `total` items; the job types `zip_compress` and `zip_extract` are user-visible; `extract` is the text-extraction job).
