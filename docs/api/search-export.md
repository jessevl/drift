# Search, Download and Export API

Implemented in `backend/internal/search` and `backend/internal/export`. All endpoints need a signed-in user who is a member of the workspace (401 / 403).

## `GET /api/search`

| Parameter | Meaning |
| --- | --- |
| `q` | The query (at most 200 bytes are used). Required unless a filter (`kinds`, `by`, `modified`), `types` or `due` is set; see Filters only below. A `person:Ana` term (or `person:"Ana Maria"`) is taken out of the words and keeps only photos with a face of that person (People, by name ignoring case); tasks are then not searched. |
| `workspace` | Workspace id (required). |
| `scope` | A folder id: only items below it (and tasks of lists below it). 404 for an unknown or trashed folder, 400 for a non-folder. |
| `types` | Comma-separated item types to return. Task results are returned unless `types` is given without `tasks`. |
| `limit` | 1 to 100 (default 20), applied to items and to tasks separately. |
| `kinds` | Comma-separated glyph kinds (`pdf`, `image`, `page`, `folder`, ...), the same filter as folder listings. While `kinds`, `by` or `modified` is set, tasks are not searched. |
| `by` | Comma-separated user ids: only items whose last editor is one of them. |
| `modified` | `today`, `week`, `month` or `year`: only items changed within it (400 otherwise). |
| `due` | `soon`: only open tasks whose due date is today or in the next 6 days (UTC dates, or the client's with `today`). Items have no due date, so none are returned; `kinds`, `by` and `modified` leave tasks out as usual. 400 for any other value. |
| `today` | With `due=soon`: the client's local date (`YYYY-MM-DD`) that starts the window, so a task due today stays in it near midnight outside UTC. Accepted within a day of the server's UTC date, else 400. |
| `include` | Comma-separated parts to search: `names`, `content`, `tasks`, `rows` (default: the first three; records of bases only when `rows` is listed). Search-as-you-type should send `include=names`: that part is built for the 150 ms budget, while ranking document text for a common word reads many documents (about a second on 1M items). |

Response `200`:

```json
{ "query": "voice",
  "items": [ { "id": "...", "name": "Voice memo.bin", "type": "file", "parent": "...", "path": "/a/b/", "icon": "", "color": "",
               "mime": "", "size": 123, "updated": "...", "excerpt": "", "folders": ["Clients"], "match": "name" },
             { "id": "...", "name": "Plan.dpage", "match": "content", "snippet": "... the <mark>voice</mark> of ..." } ],
  "tasks": [ { "id": "...", "title": "...", "titleSnippet": "<mark>Call</mark> dentist", "descriptionSnippet": "...", "dueDate": "", "priority": "",
               "list": "<.dtasks item id>", "listName": "Groceries.dtasks", "completed": false, "rank": -1.2 } ],
  "rows": [ { "id": "<row id>", "base": "<.dbase item id>", "baseName": "Hiring", "title": "Rui", "field": "f_notes", "fieldName": "Notes",
              "snippet": "met at the <mark>voice</mark> workshop" } ] }
```

- **Filters only** (no `q`): the items that pass `kinds`, `by`, `modified`, `types` and `scope` are listed by last change, newest first, up to `limit`, all with `match: "name"` and no snippet (the walk is `idx_items_updated`, so it stays cheap on a large drive). `include` is ignored and no tasks are returned, except with `due=soon`, which lists the open tasks due in the window, soonest first, and no items. With a `q` as well, `due=soon` narrows the task search to the window.
- **Names** (`match: "name"`): queries of 3 or more characters use the trigram index, so any substring of a name matches ("voice" finds "Invoice-2026.pdf"). Names that *start* with the query come first, then the others (in index order, not by relevance). Queries of 1 or 2 characters search the word index of the names instead: names whose first word starts with the query come first, then names with any word starting with it ("in" finds "Invoice.pdf" and "Old invoice.pdf"). Short queries search names and tasks only, never document text.
- **Tags** (`match: "tag"`): with `include` naming `names` (or empty) and a query of 3 or more characters, the remaining slots are filled first with items carrying a tag that starts with the query (as typed, in lower case or capitalised, or its singular), exact tags first, then the most recently changed, each with a `snippet` such as `Tagged <mark>recipe</mark>`. Read from `item_tags` on `idx_item_tags_tag`. Items already returned as name matches are not repeated.
- **Content** (`match: "content"`): the remaining slots are filled with items whose name or document text contain every word of the query as a word prefix, best bm25 match first, with a `snippet`. Items already returned as name or tag matches are not repeated. A name match whose extracted text (Markdown, PDF, pages, Office documents) also holds every word gets a `snippet` of that text too, with `match` still `"name"` (one lookup per result, only when `include` has `content` and the query has three letters or more); the palette shows it in the preview.
- **Snippets are HTML-safe**: the text is escaped and the hits are wrapped in `<mark>`. Clients can render them as HTML.
- A page folder is its index page everywhere, so folder rows with an index are never results; the index page (and every subpage, with its own extension) is. Each item result carries `updatedBy`.
- **Rows** (`include=rows`): records of bases are their own group, never items. Queries of 3 or more characters match the trigram index over the rows' search text (`base_rows_fts`, read only through `bases.SearchRows`: with up to 20 visible bases one MATCH per base on its `base` and `search` columns, with more one MATCH on `search` joined to the visible bases); shorter ones find no rows. Only live rows of live, visible bases of the workspace are found (within `scope` when given), up to `limit`, grouped by base in the order their first hit came, each with the record's primary value (`title`), the first cell in field order whose text holds the query (`field`, `fieldName`) and an HTML-safe `snippet` of it. While `types`, `kinds`, `by`, `modified`, `due` or a `person:` term is set, no rows are searched. A client opens a row at `/i/<base>?row=<id>`.
- Trashed and hidden items never appear, and tasks of a trashed list are not found.
- The query is quoted for FTS5, so operators and punctuation in user input are plain text.

## `GET /api/items/{id}/download`

For pages, task lists and whiteboards. `404` for trashed items, `400` for folders, plain files are served as their bytes (see downloads.md).

| `format` | Response |
| --- | --- |
| (none) | The package: an uncompressed zip (`manifest.json`, `doc.json`, `assets/<sha256>.<ext>`), streamed with an exact `Content-Length`, `ETag` and `If-None-Match` support. Task lists carry their tasks in `doc.json` (`"tasks": [...]`). Assets whose bytes are not stored yet are left out. |
| `md` | Pages only: Markdown (`text/markdown`), the title as a level-one heading. Block types without a Markdown form are written as plain paragraphs. |
| `json` | The plain JSON form `{"format", "version", "meta", "doc"}` that uploads also accept (no assets). |

The package is read back with `pkg.Read` into the same document; see `internal/types/pkg`.

### Page folder package (`.dpages`)

A page with subpages is one `.dpages` file in downloads, zips, workspace exports, copies, uploads and WebDAV. A `.dpage` package stays a plain page package (a `.dpage` upload that holds `pages/` is refused as a plain file). The extension comes from the type registry (`types.PageFolderExtension()`), never from a literal.

```
manifest.json                         the index page: {"format": "drift/page", "version": 1, "meta": {...}, "id": "<index page id>", "folder": "<folder id>"}
doc.json                              the index page's document
pages/<n>-<slug>/manifest.json        a subpage: format, version, meta, "id" (its page id), "name" (without extension),
                                      and "folder" (the id of its folder) when it has subpages of its own
pages/<n>-<slug>/doc.json
pages/<n>-<slug>/pages/<n>-<slug>/... deeper levels, same layout
assets/<sha256>.<ext>                 ONE assets directory at the root, shared by every page, each blob once
```

- Stored (not compressed), no directory entries, no timestamps: the size is computed from metadata alone (`pkg.Size`), like the other packages. The index is not counted among the subpages.
- `<n>` is the position among the siblings (from 1, ordered by name when exporting); only the number decides the order on import, `<slug>` is the name as lower-case ASCII for people unzipping (`page` when empty, 40 characters at most).
- Limits: 16 levels, 2,000 subpages, and the existing limits of one package (1 GB, 2,000 assets, 10 MB per document). Unknown entries, duplicates, path traversal and a subpage without both files are refused.
- Ids that are not 15 lowercase letters or digits, or are repeated in the package, are ignored on import; the importer keeps the others where they are free.
- A page folder holds only pages, so `pages/` never holds anything else. A package without `pages/` is a page folder with only its index when it is called `.dpages`.
- Read with `pkg.ReadTree`, written with `pkg.Write` (`Document.Folder` marks a page folder; `Document.Pages` holds the tree). The server builds it in `export/pagefolder.go` and recreates it in `items/pagefolder_import.go`.

## `GET|POST /api/workspaces/{id}/export`

A streamed zip that mirrors the folder tree: folders as directories (empty ones too), native items as their packages (stored, not compressed), files as uploaded, and `tasks.csv` at the top (`tasks (2).csv` when an item has that name). Trashed and hidden items are left out. Items that cannot be exported, for example a file whose bytes are missing, are listed in `EXPORT-NOTES.txt`. CSV cells that start with `=`, `+`, `-` or `@` get a leading apostrophe so spreadsheets do not run them as formulas.

Any member of the workspace may export it. `POST` takes the token in an `application/x-www-form-urlencoded` body (`token=<auth token>`), like the other downloads, so the browser's own download can start it (Settings, Storage, "Download everything (.zip)"); the answer is the same. `drift tree` writes the same content into folders ([guides/BACKUPS.md](../guides/BACKUPS.md)), and its folders carry the folders' modified times, which the zip's folder entries carry too.
