# Architecture

How Drift is put together and the rules that keep it fast. [product.md](product.md) describes what each part does, [api/](api/README.md) holds the endpoint contracts.

## Overview

One Go binary (PocketBase plus Drift's own packages) serves the API, realtime events, WebDAV and the built React app. Data lives in PocketBase's SQLite database and a blob store (`pb_data/storage`, or S3). The browser keeps an offline copy in IndexedDB and syncs through the engine described below. Everything ships as one container.

```text
browser: React app ─ stores ─ sync engine ─ IndexedDB (Dexie)
                                  │  PocketBase records, /api/*, SSE
server:  Go + PocketBase ─ internal/* packages ─ SQLite (pb_data) + blob store
                                  │  WebDAV /dav, public /s, /r and /f
```

The workspace is a file system. Every item is a folder or a file. Pages, task lists, whiteboards, bases, smart folders and albums are *native* files: their content lives in the database, but they are moved, copied, renamed, downloaded, uploaded, shared and listed over WebDAV like any file. This is why there is one tree and one set of operations, and why Pages, Tasks, Whiteboards and Bases are views over it instead of separate stores.

Drift is a single-process app. Realtime events, locks and rate limits are kept in that process.

## Data model

### Items

`items` is the one collection for the tree.

| Field | Meaning |
| --- | --- |
| `type` | `folder`, `page`, `tasks`, `whiteboard`, `base`, `smart`, `album` or `file` (from the type registry) |
| `parent` | A folder id, or `''` for the workspace root. Never NULL. |
| `name`, `nameKey` | The name with its extension (`Budget.dpage`), and its normalized, case-folded key. Unique per parent. |
| `path` | The ancestor folder ids, `/a/b/`. Written only by the server. A subtree is the range `path >= :prefix AND path < :prefix || char(0x10FFFF)`. |
| `doc` | Content of native types. Loaded on demand; never in listings or realtime payloads. |
| `docText`, `excerpt`, `previewStructured` | Derived from `doc`, or from text extraction for files. Feed search and previews. |
| `createdBy`, `updatedBy`, `lastEditedBy` | `updatedBy` is the last writer, also for deletes; `lastEditedBy` is the last person to change content or name. |
| `size`, `nativeCount`, `lazyCount`, `childCount` | Counters, kept by deltas. `workspaces.rootCount` is the child count of the root. |
| `index` | On a folder: the index page of a page folder. |
| `viewSettings` | View mode, sort, filters, columns and description of a folder or list. |
| `meta`, `takenAt`, `lat`, `lon`, `thumbHash`, `thumbs` | Extraction results and thumbnails of files. |
| `phash`, `mediaGroup`, `timelineHidden` | Photo analysis: perceptual hash, live photo or burst group, and members the timeline folds away. |
| `deleted`, `deletedRoot` | Trash. A trashed subtree restores as one. |
| `hidden`, `system` | Files made by WebDAV clients, and system folders such as the journal and the inbox. |

Other important tables:

- **Content:** `tasks`, `base_rows`, `base_links`, `album_items`, `item_links` (links and embeds between items), `item_tags`, `item_assets` (the blobs a document refers to).
- **Files:** `blobs` (bytes by hash, with a row per workspace), `file_versions`, `doc_versions` (page and board snapshots).
- **People and access:** `workspace_members`, `user_item_state` (star, last opened, offline mark), `shares`, `file_requests`, `app_passwords` (also the secrets of linked phones), `linked_access`.
- **Photos:** `memories`, `media_months` (counts per month), `photo_settings` and `photo_scopes` (the folders Photos shows), and the face tables `faces`, `people` and `face_scans`.
- **AI:** `ai_vectors` and `ai_done`.
- **Operation:** `jobs`, `activity`, `notifications`, `rate_limits`, `office_locks`.

The AI and face tables are plain SQL tables, not collections, so they are never synced to devices, sent over realtime or exported. Deleting an item purges its rows.

### Rules that never break

- **`parent`** is a folder id or `''`, never NULL. Only folders contain items.
- **`path`** is written only by the server. A move is one statement that rewrites the descendants' paths.
- **Names are unique per folder, ignoring case in the Unicode sense.** A unique index on `(parent, nameKey, workspace)` enforces it. Triggers fill `nameKey` through the SQL function `drift_namekey`, which `internal/namekey` registers on every connection; a tool without that function cannot write to `items`. Conflicts get a " (2)" suffix, or a 409 where the caller asked for one, never a silent overwrite.
- **Counters change only by deltas**, along the ids in `path` and in the transaction of the write. A `COUNT(*)` on every write would make a large folder slow. `items.Recount` and `items.CheckCounters` are for bulk loads and tests.
- **Blobs are immutable and addressed by content.** Moves and renames never touch blob storage, and identical files share their bytes. Garbage collection removes unreferenced blobs after 24 hours, and within minutes when a person deleted the file for good.
- **Hot paths use `app.DB()` with bound parameters.** User input is never concatenated into SQL. The one place where identifiers enter DDL, the indexes of large bases, checks them against `^[A-Za-z0-9_]+$`.

### Native files and packages

Native files are exchanged as an uncompressed zip (`manifest.json`, `doc.json`, `assets/<sha>.<ext>`; bases add `rows.ndjson`). Packages are built on demand, never stored, and a download followed by an upload gives the same item. The limits are in `internal/types/pkg`.

A page with subpages is a **page folder**: a folder whose `index` points to a page of the same name. Every interface presents it as one file (`Budget.dpages`), so a person never sees a page split into a folder and a file. Subpages stay separate records, so links, search and sync work per page. A page folder holds only pages.

### Accounts and devices

The first account is the owner (`users.owner`). Standalone, the owner's e-mail and password are mirrored into a PocketBase superuser, so one set of credentials opens the database admin; superusers are refused from public addresses. Sign-up never creates the owner: a server without one prints a link that works once, or reads `DRIFT_ADMIN_EMAIL` and `DRIFT_ADMIN_PASSWORD`. Under Yard, Yard pushes the people and their roles, and password sign-in is closed. See [api/accounts.md](api/accounts.md), [api/setup.md](api/setup.md) and [api/suite-accounts.md](api/suite-accounts.md).

A linked phone holds a device secret, which it trades for session tokens of one hour. The secret is stored as a hash and cannot create or remove other devices. Removing the device refuses new sessions. See [api/devices.md](api/devices.md).

### Migrations

`backend/migrations/` holds PocketBase Go migrations, applied in file-name order. They are idempotent (a test runs each twice) and have no down migration. Index and `WHERE` clauses are written exactly as the queries use them, and query-plan tests check that the indexes serve. The numbers 019, 021, 025 and 027 are unused and must stay so. [CONTRIBUTING.md](../CONTRIBUTING.md#adding-a-migration) has the steps.

## Backend

`cmd/drift/main.go` only wires packages together and registers the commands. Packages live under `backend/internal/`; each exposes `RegisterRoutes` and/or `RegisterHooks`, called from `internal/server`. Handlers take `core.App`, so tests can pass a temporary app.

| Area | Packages |
| --- | --- |
| Foundation | `config` (environment), `server` (middleware, CSP, limits, static files, routes), `auth`, `accounts`, `setup`, `suite` (Yard), `workspaces` (`RequireMember`, the first call of every workspace handler), `testutil` |
| Items | `items` (hooks, paths, counters, move, copy, trash, listings, media timeline), `types` (generated registry), `types/pkg` (packages), `namekey`, `preview`, `assets`, `activity` |
| Files | `blobs`, `uploads` (tus, batches, quotas), `export`, `archive`, `versions`, `thumbs`, `extract` (EXIF, text, audio tags), `analyze` (photo hashes), `mediagroup`, `filepreview`, `officeoutline`, `imageedit` |
| Documents | `patch` (page and board merges), `realtime`, `doclog` (history), `search`, `notify`, `seed` |
| Sections | `bases`, `bases/formula`, `basepack`, `smart`, `smart/engine`, `albums`, `albumdoc`, `memories`, `mediamonths`, `places`, `packs`, `photoscope`, `faces`, `unsplash` |
| Access | `webdav`, `devices`, `sharing`, `office`, `officelock`, `linked`, `importer` |
| Backup | `index`, `restore`, `suiterestore`, `filesguard` |
| AI | `compass` |
| Operation | `jobs`, `memory`, `bench` (build tag `bench`) |

**Frameer's Go kit.** What Drift shares with the other apps of the suite (accounts under Yard, the job queue, rate limits, common middleware, static files, the test server, the Compass client) comes from `github.com/jessevl/frameer/go`. `backend/go.mod` points it at the submodule in `frontend/frameer/go`, so the submodule pins its version. Drift's packages of the same name bind the kit to Drift's values.

**Authorization.** `internal/server/authz_matrix_test.go` lists who may call each route and exercises each one as anonymous, non-member, member, admin and owner. A new route without an entry fails the tests.

**No CGO, no external tools.** SQLite is the pure-Go driver. HEVC, AVIF and PDF decoding run as WebAssembly on wazero, compiled on first use and released when idle. HEVC is libde265, built by `scripts/wasm/build-hevc.sh`. Color management and HDR tone mapping are in `thumbs/colour`.

**Memory.** `internal/memory` sets a soft limit (192 MiB unless `GOMEMLIMIT` or `DRIFT_MEMORY_LIMIT_MB` says otherwise). Place data, search vectors and decoders load on first use and drop when idle, so an idle server stays small.

### Jobs

Slow work (hashing, thumbnails, extraction, copies of large folders, garbage collection) never runs in a request. `internal/jobs` is a durable queue on the `jobs` collection with deduplication, priorities, retries with backoff, limits per type, and recovery after a restart. `DRIFT_JOB_WORKERS` sets the worker count (2 by default). Nightly jobs purge the trash, thin history, collect blobs, make memories and write the readable index.

### Realtime

PocketBase's server-sent events, filtered by workspace membership, with these topics:

| Topic | Event |
| --- | --- |
| `items/*`, `tasks/*` | Record changes, with `doc` removed |
| `folders/<id>`, `folders/root:<workspaceId>` | A change in a folder outside the sync set, at most one every 250 ms, so that uploading many files does not send an event for each |
| `folders/structure:<workspaceId>` | After move, copy, trash, restore, promote and demote; clients reload |
| `folders/base:<id>`, `comments/<baseId>` | Base rows and record comments |
| `photos/<workspaceId>` | The folders Photos shows changed |
| `notifications/<userId>` | A person's inbox |
| `presence/<itemId>`, `presence/office:<workspaceId>` | Who has an item open |

A client subscribes first and fetches after, so nothing between the two is missed.

### Search

SQLite FTS5: a trigram table on names (so "voice" finds "Invoice-2026.pdf"), word tables on document text and tasks, and a trigram table on base rows. The tables keep trashed items, because removing 100,000 rows from them would make deleting a folder slow; every query filters them out. Queries of one or two characters use a word index.

### Smart folders

A `.dsmart` item stores rules, never results. `internal/smart/engine` compiles them to SQL that starts from the most selective index, pages by key, and stops after two seconds with a partial answer. The fields are defined in `shared/smart-fields.json`; the sentence parser exists in Go and TypeScript and both pass the same fixtures. Results are computed per viewer, which is why smart folders cannot be shared by public link. `engine/rows.go` runs rules over records of bases.

### Bases

A base's `doc` holds its schema and views. Rows live in `base_rows`, with the cells as JSON keyed by field id, so 100,000 rows can be paged, indexed and patched by cell.

- **Writes** go through `POST /api/bases/{id}/rows/batch`, which is idempotent. Each cell is last-writer-wins by a hybrid logical clock.
- **Computed fields** are evaluated on the server in dependency order inside the write's transaction; more than 500 dependent rows go to a job. A TypeScript twin evaluates the same formulas offline. The functions are listed in `shared/formula-functions.json`, and both engines must pass `shared/formula-vectors.json`.
- **Indexes.** Large bases get expression indexes for the fields they sort, filter and group by, and covering indexes for their charts and pivots. They are made when a view is saved or a query repeats, at most 8 of each kind, and the least recently used makes room.
- **Windows.** Up to 5,000 rows a base syncs whole. Larger ones load in windows; the server orders, groups and lays out sub-rows so the grid can jump anywhere.
- **Schema changes** are keyed patches, so two people can edit different fields or views at once. Type conversions are resumable and keep the text of cells that do not fit.

### Page and board history

`doclog` takes compressed snapshots into the blob store: after 5 minutes idle, after 30 minutes of continuous editing, on leaving, on demand and before a restore. Identical documents share a blob. A nightly job thins old snapshots; named versions are kept. A restore is itself a new version, so it can be undone.

### AI

The server is the only thing that talks to Compass. `compass` reads which tasks Compass offers; a feature that is not offered is not listed to the browser, which then shows nothing. Background reading runs one request at a time, with lower priority than what a person waits for. Vectors are kept in `ai_vectors` and searched in memory. Faces come from Compass too; grouping and matching are Drift's (`faces`). See [api/compass.md](api/compass.md) and [api/people.md](api/people.md).

### Outside access

- **WebDAV** at `/dav/<workspaceId>/` runs over a SQL file system with app passwords. Native files can be read and written as packages; a stale write becomes `Name (conflict).ext`.
- **Sharing.** Public links (`/s/`), file requests (`/r/`) and form links (`/f/`) are checked in one place: token hash, expiry, password, and that every id the caller names lies under the shared item. The public page is its own Vite entry, and the build fails if it imports the editor, Excalidraw, the router or the sync layer statically.
- **Linked folders** are not items. Directories are listed live and read-only, and a path that resolves outside the folder's real root is refused.
- **Office editing** takes a lock per file that uploads, WebDAV writes and restores respect. One editing session makes one version.

### Readable backups

`internal/index` writes a plain-text table of contents next to the blobs (`<storage>/index/<workspace id>.tsv`), nightly, at a clean stop and at start when it is out of date. It says which blob holds which file, so a copy of the files alone can be read without Drift. The format is described in [guides/BACKUPS.md](guides/BACKUPS.md). `drift tree` (`internal/restore`) rebuilds the folder tree from a data folder or from the index; it works on a copy of the database, so it can never change the source. `internal/suiterestore` lets Yard put chosen files from a backup back into Drift ([api/suite-restore.md](api/suite-restore.md)).

## Type registry

`shared/item-types.json` is the source of truth for item types: extension, storage, MIME type, package format, sync policy, icon, and flags such as `container`, `versioned` and `dedicatedView`. `make gen` checks it against its schema and writes the Go and TypeScript code. `make check` fails when generated files are stale.

`src/items/registry.ts` adds the interface slots of each type (icon, thumbnail, actions, `View`, `Preview`, `Embed`). Code outside a type's own module never tests `item.type === 'page'`; it asks the registry. Adding a type is described in [CONTRIBUTING.md](../CONTRIBUTING.md#adding-an-item-type). Native extensions start with `d` so they do not clash with other apps.

## Frontend

React 19, strict TypeScript, TanStack Router, Zustand, Dexie, Tailwind 4 on Frameer tokens, Vite. Frameer, the shared UI kit, is a git submodule at `frontend/frameer`, imported as `@frameer/...`.

```text
src/
  app/          providers, start-up, the shell (rail, panes, docked bar, side panel, phone), route views, PWA
  routes/       TanStack Router file routes
  api/          thin PocketBase and fetch modules; components never call PocketBase directly
  sync/         sync engine, IndexedDB schema, merge rules, upload queue, presence (see sync/README.md)
  stores/       Zustand stores, one concern each; stores/selectors/ holds pure, tested selectors
  items/        shared item UI: registry, listings, actions, drag and drop, previews, Quick Look, versions,
                sharing, the photo and office editors, the bases model, pickers
  page-editor/  the page editor: one Slate editor for the whole page
  editor/       what surrounds it: block cards and menus, pickers, outline, presence, the AI panel, the stored format
  features/     home, drive, pages, tasks, whiteboards, bases, smart, search, settings, focus, auth
  offline/      files kept for "Available offline"
  share/        the public pages (a separate entry)
  sw/           the service worker
  lib/          small utilities
  generated/    generated from shared/ (never edit)
```

Feature code never imports from another feature; it goes through `src/items`, `src/stores`, `src/sync` or `src/lib`.

### Sync engine and offline

Everything the UI shows comes from IndexedDB; `src/sync/engine` keeps it in line with the server. A change is written to IndexedDB at once, stamped with a hybrid logical clock, and queued. The queue replays strictly in order. Move, copy, promote, trash and restore are operations of their own, not field edits, so they replay correctly after being offline.

| Content | Merge |
| --- | --- |
| Item fields | Per field, last writer wins |
| Pages | Block by block |
| Whiteboards | Element by element, by version |
| Bases | Key by key for the schema and views, per cell for rows |
| Task lists | The document as a whole; tasks are records of their own |

Native items and the folders that lead to them are on the device, with `doc` fetched on demand. Files and folders without native items load per folder, which keeps a workspace with a million files usable. Files marked "Available offline" are served from Cache Storage by the service worker. An item the server refuses stays as "Not saved" with the reason. [src/sync/README.md](../frontend/src/sync/README.md) documents the engine.

### Stores and listings

`itemsStore` holds synced items and is fed only by engine events. `driveStore` joins synced children with server pages of folders that load on demand (keyset pages, ETags, a cached first page). Components read through selectors, pure functions tested on fixture trees.

### The shell

Frameer's `AppFrame` lays out the rail, the pane, the stage with its docked bar, and the side panel. Views register their tools with `useStageTools`, so the bar shows them on a desktop and the More menu on a phone. A view with its own scroll container uses `stageScroll` and `STAGE_SCROLL`, because content scrolls under the bar. The shell follows the window width only: phone below 768 px, a floating pane up to 1100 px, the full layout above. The rules are in the [design reference](design/README.md).

### Page editor

`src/page-editor/` edits a whole page in one Slate editor and one editable element, so the caret, selections and a phone's keyboard never change field.

- **Stored format.** A page is a map from block id to block (`editor/stored.ts`). The format, and names such as `data-yoopta-block-id`, come from the Yoopta editor and are kept so that stored pages and exports stay readable. `adapter.ts` converts both ways and changes only the blocks that were edited. A block of an unknown type is carried unchanged.
- **Blocks** are a registry (`blocks/index.ts`): one module per type with its view, keys, shortcuts and menu entry.
- **Assets.** Images are `asset:<sha256>` references. The client hashes the file and writes the reference at once, then queues the bytes, so pasting works offline. Other items are embedded by reference.
- **Saving.** `useItemDocument` saves after a short pause and when the page is left. `saveGuard.ts` refuses a save that would empty blocks the person did not touch. Changes from others are applied as operations on the blocks they changed, so the caret and the undo history stay.

### Photo editor

`items/edit/photo/` is a lazy chunk. An edit is a *recipe* of values (`engine/recipe.ts`), stored with the version it made, next to the untouched original. Two renderers share the same parameters: a CPU reference in float64 and WebGL2 passes, which tests hold within 1/255 of each other. They work in linear Rec.2020 and keep Display P3 for P3 originals. The screen shows a proxy of about 2 megapixels; saving renders the full size in a worker. Old recipe versions are converted when read, so an old edit renders as it did.

A look is a set of the editor's own values in `shared/looks/`. `make looks-import` converts them from the presets in `third_party/emulsion-presets` and adds what the presets cannot carry from `scripts/looks-overlay.json`. `shared/looks/legacy` and `shared/looks/retired` hold looks that are no longer offered but that saved edits may name. Tests keep each look within limits it measured on test pictures. The controls take Lightroom's ranges and directions; their curves are Drift's own approximations.

### Office editor

`items/office/builtin/` hosts BetterOffice, a WebAssembly editor for Word, Excel and PowerPoint files, inside Drift's own toolbars and panels. It runs in the page and loads only from Drift's origin, so no document server is needed and files never leave it. `e2e/office-contract.spec.ts` checks the parts of its interface Drift depends on; run it after an upgrade.

### Whiteboards and map

Excalidraw runs in a lazy chunk with self-hosted fonts, and Drift's toolbar replaces its own. The map uses Leaflet with markers drawn by React; OpenStreetMap tiles are the only request the app makes to another origin by default, and the bundled outline avoids it.

## Performance rules

1. Never load every item. Native items sync, the rest loads per folder.
2. Page by key, never by `OFFSET`, and skip total counts. Jumping into a large base is the one exception.
3. Write counters by delta along `path`.
4. A move is one statement.
5. No realtime event per file.
6. Slow work runs in jobs.
7. Download URLs are immutable and can be cached for good.
8. WebDAV does not go through the record API.
9. Viewers, editors, Excalidraw, charts, the map and the settings pages are lazy chunks.

`make bench` measures the server on a seeded workspace of one million items and prints each result beside its budget. The main ones: a first page of any folder under 100 ms, a search by name under 150 ms, moving a folder of 100,000 items under 2 s, a filtered page of a 100,000-row base under 120 ms with an index, and a chart under 500 ms. In the browser, a folder visited before opens in under 50 ms.

## Origins

Drift began with modules ported from [Planneer](https://github.com/jessevl/planneer) at commit `a73f6b2`. Those files keep a header line `Ported from planneer@a73f6b2:<path>` or `Based on ...`, which gives the origin of the code; leave those lines alone.
