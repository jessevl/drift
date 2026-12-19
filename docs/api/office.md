# Document editor

Drift edits `.docx`, `.xlsx` and `.pptx` in the browser with its built-in editor (BetterOffice, Rust engines compiled to WebAssembly). The server's part is the lock that keeps one editor per file, the save, editing presence and blank documents (package `internal/office`, locks in `internal/officelock`). There is no document server and no WOPI host; other formats (OpenDocument, legacy `.doc`/`.xls`/`.ppt`, PDF) have their preview and a download only ([limitations](../limitations.md)).

All routes take normal auth. The lock and save routes accept any workspace member and only `.docx`, `.xlsx` and `.pptx` files (400 otherwise; 404 missing or trashed, 403 not a member).

## The lock

The editor holds the office lock (table `office_locks`, one row per file) while a file is open for editing. Lock ids start with `builtin:` and live 2 minutes; the page renews its lock every 30 seconds, so a tab that dies frees the file within two minutes. Every call that takes or renews a lock also writes presence (`office_sessions`) and pushes it on `presence/office:<workspaceId>` (below). Expired locks count as no lock; a nightly job (`drift_office_purge`) deletes them and presence rows older than a day.

### `POST /api/items/{id}/office-lock`

Opens the file for editing. `{"mode": "edit", "lock": "builtin:…", "version": "<current version id>"}` when the lock was free; otherwise `{"mode": "view", "holder": NAME, "self": bool, "message": "Being edited in the document editor by NAME"}` (`self` is true when it is the caller, in another window), or `{"mode": "view", "notice": …}` when a desktop client holds a WebDAV lock on the file or a folder above it. Always 200; the page opens read-only on `view`.

### `POST /api/items/{id}/office-lock/refresh`

Body `{"lock"}`. The 30-second heartbeat: renews the caller's lock, or takes it again when it lapsed and nobody else took it. `{"editors": [{"user", "name"}]}` (everyone whose heartbeat on the file is less than 90 seconds old), or 409 with the `view` body above when someone else holds the file now.

### `POST /api/items/{id}/office-lock/release`

Body `{"lock"}`. 204. Releases the lock only if it is the caller's (a stale id does nothing) and ends the caller's presence. Sent with `keepalive` on close and on `pagehide`; a tab that dies without it frees the file when the lock lapses.

### What the lock does to other writers

| Writer | While the editor holds the file |
| --- | --- |
| Upload "replace" (HTTP) | 409 "Being edited in the document editor by NAME." |
| WebDAV PUT over the file | 423 Locked with the same message |
| Version restore | 409 with the same message |
| Image edit save | 409 with the same message |
| Rename, move, trash | Allowed; the editor keeps saving by item id |

The other direction: a file that a desktop client has locked over WebDAV (on the file, or on a folder above it with infinite depth) opens in the editor read-only with a notice. The WebDAV lock table stays in memory (`webdav/locks.go` mirrors each lock by path); `office.Service.DAVLocks` asks it by item.

## `POST /api/items/{id}/office-save?lock=ID&ifVersion=VID`

The body is the document's bytes (any content type, at most 100 MB; 413 above it or when the workspace is full, the quota also enforced while a chunked body streams in). Needs the caller's own lock (409 with the `view` body when someone else holds it; a lapsed lock nobody took is taken again; 400 without a lock id). `ifVersion` is the version the editor opened, then the one the last save returned; a different current version is 409 `"NAME" was changed since you opened it` (the page offers Save as copy and Overwrite; Overwrite leaves `ifVersion` empty). Identical bytes add nothing. Returns `{"version", "sha256", "size"}`; search indexing, thumbnails and folder notifications follow as for uploads.

**One version per editing session**. The first save under a lock adds a version labelled "Edited in the document editor" (`createdBy` = the saving user) and one `versioned` activity row (`data.editor = "office"`). Later saves under the same lock move that version to the newest blob (`items.ReplaceVersionBlob`, the single exception to immutable version rows), so autosaves do not flood the history. The session ends when the lock is released or expires, or 30 minutes after its first save; the next save starts a new version. Superseded blobs lose their reference and the normal garbage collector removes them after its grace period. Retention treats the editor's label like no label: editor versions expire like any other, while a label a person typed keeps a version forever.

## Presence

### `GET /api/office/editing?workspace=ID`

Any workspace member. `{"items": {"<fileId>": [{"user", "name"}]}}`: the files of the workspace that someone has open in the editor (heartbeat less than 90 seconds old, file not trashed). The Drive rows show an "Editing" chip from it (the names are the tooltip) and Quick Look a facepile. This is the snapshot a listing fetches once when it opens; changes then arrive over realtime.

### Realtime: `presence/office:<workspaceId>`

The presence layer's channel (see [presence](presence.md)) for editing: members of the workspace who subscribe to the topic receive `{"item", "user", "name", "editing": true|false}` when someone takes a file's lock, on each heartbeat (so a client can expire a person whose tab crashed: the client drops entries not repeated for 90 seconds), and when the page releases it. Nothing is stored beyond `office_sessions`; non-members receive nothing.

## `POST /api/items/office/new`

`{"workspace", "parent"?, "kind": "docx"|"xlsx"|"pptx", "name"?}` creates a blank document from an embedded template (`backend/internal/office/templates`, made by `scripts/gen-office-templates.py`) and returns `{"id", "name"}`. Name conflicts get the usual " (2)" suffix; the extension is added when missing. The create menu then opens it in the editor.
