# Sync engine and offline database

Offline-first reads and writes of items and tasks. Everything the UI shows comes from IndexedDB (`drift-offline`); the engine keeps it in line with the server.

```
UI / stores ──► adapter.ts ──► engine (syncEngine) ──► IndexedDB ──┐
                                   ▲                              │ queue, replayed in order
                  realtime events ─┘                              ▼
                                                              server (itemsApi, taskRecordsApi)
```

## What syncs

| Kind | Policy (from `shared/item-types.json`) | On the device |
| --- | --- | --- |
| `page`, `tasks`, `whiteboard`, `base` | `full` | Metadata always; the document (`doc`) on demand |
| `folder` | `skeleton` | While `nativeCount > 0`, or while the subtree holds no bytes (`size = 0`: a new, empty folder, or one that holds only empty folders) |
| `file`, folders that hold files and no native items | `lazy` | Never (listings load them) |
| tasks (records) | | Every task of the workspace |

`inSyncSet(item)` and `syncSetFilter(workspace)` express this once; the server query and the local checks agree.

## Public API (`import { syncEngine } from '@/sync/engine'`)

Stores and views should call the functions of `adapter.ts` (`offlineCreateItem`, `offlineUpdateItem`, `offlineMoveItems`, `offlineTrashItem`, `offlineCreateTask`, ...). They build complete records and talk to the engine.

| Method | What it does |
| --- | --- |
| `init()` | Restores the clock, listens for online, offline and tab visibility, starts the queue. Idempotent. The sync store calls it. |
| `destroy()` | Removes listeners and subscriptions. |
| `setWorkspace(id)` / `getWorkspace()` | The workspace the engine works for (`load` sets it too). |
| `load(workspaceId, { forceFullRefresh? })` | Emits the device's copy at once, then fetches the changes since the last sync (everything on a first load), merges them, reconciles ids, emits the result, and schedules the queue. Offline or on a server error it returns the cache (`fromCache: true`). |
| `ensureDoc(itemId, forceRefresh?)` | The item with its document, fetched when somebody changed it since the device last looked. Offline it serves the cache. Returns `{ item, doc, contentAvailableOffline, contentMayBeIncomplete }`. |
| `startRealtime()` / `stopRealtime()` | Subscribes to `items/*` and `tasks/*` and merges events into IndexedDB. Changes made before the server confirms the subscriptions are not announced: a `load()` started after `startRealtime()` holds its server fetch until they are confirmed (at most 5 s), and a confirmation that comes when no load has yet to fetch runs a delta load. While a load brings in the server's changes `onServerLoads(listener)` hears how many run (apart from the data events, whose order the stores rely on), and the sync state reads Syncing. Folders watched before the start check their listings once confirmed. When the connection comes back after a drop (`PB_CONNECT` with a new client id), every watched folder gets a `folder-changed` event with `changed: 0` and the workspace reloads, because events sent meanwhile were lost. |
| `watchFolder(id)` / `unwatchFolder(id)` | Subscribes to `folders/<id>` (`'root'` for the workspace root). Counted: each watch needs its unwatch. Watches survive a `stopRealtime()`/`startRealtime()` cycle. |
| `recordItemChange('create' \| 'update', input, { changedFields?, doc? })` | Writes locally, queues the push. `doc` is the new document as a JSON string. |
| `moveItems(ws, ids, target)` | Moves locally (parent, path, descendants' paths) and queues one move. `target` is a folder id or `'root'`. |
| `trashItem(ws, id)` | Removes the item and everything below it from the device and queues the trash. |
| `copyItems(ws, ids, target, rows?)` | Shows copies under temporary ids and queues the copy. Items the device does not keep (files, folders outside the sync set) are shown from the caller's rows, else fetched when online, without what is inside a folder. The server's copies (own ids) replace them on replay, and edits queued against a temporary copy are dropped. |
| `undoCopy(ws, copy)` | Undoes a copy given the handle `copyItems` returned: a copy not yet sent is dropped with its temporaries; one being sent or sent is waited for and the server's copies go to the trash. Resolves with the ids that left the view. |
| `promoteItem(ws, id, folderId?)`, `demoteItem(ws, folderId)`, `restoreItem(ws, id, row?)` | Promote makes the folder and moves the page in at once (a folder id is generated when none is given); demote puts the page where the folder was; restore brings back an item this device trashed and the trash has not replayed, or an item trashed elsewhere from the trash list's `row` (else fetched when online). All are queued and the server's answer is merged on replay. |
| `listNotSaved(ws)`, `retryNotSaved(id)`, `discardNotSaved(id)` | The items the server refused to create, kept on the device (below); Retry queues the create again with what the device holds now, Discard removes the item and what is inside it. |
| `recordTaskChange('create' \| 'update' \| 'delete', task, changedFields?)` | Same for tasks. |
| `processQueue(ws?)` / `forceSync(ws?)` | Replays the queue now (and uploads queued assets). |
| `getState(ws?)` | `{ isOnline, isSyncing, pendingCount, errors }`; `pendingCount` counts operations and queued assets. |
| `clearWorkspace()` | Drops the workspace's data from the device. |
| `subscribe(listener)` | Events below. |

### Events

| Type | `data` | When |
| --- | --- | --- |
| `items-changed`, `tasks-changed` | `{ action: 'create' \| 'update' \| 'delete' \| 'bulk-load', record?, records?, recordId? }` | Any change, local or remote. `bulk-load` carries the whole set (cache first, then merged). Records carry no sync metadata. |
| `not-saved-changed` | | An item the server refused to create appeared, was retried or was discarded; the sync store reloads its `notSaved` list. |
| `doc-changed` | `{ id }` | A document changed under the stores (remote patch, merge). Reload with `ensureDoc`. |
| `folder-changed` | `{ folder, changed }` | A watched folder's contents changed; invalidate its listing. |
| `data-loaded` | `{ fromCache }` | `load` finished. |
| `online`, `offline`, `sync-start`, `sync-complete`, `sync-error`, `pending-change` | | Connection and queue state (the sync store follows them). `sync-complete` with `pendingCount: -1` means a realtime message arrived. |

## Writes

1. The change is written to IndexedDB at once (the item is `pending`, its fields are stamped with a hybrid logical clock) and an operation is queued.
2. Online, the queue replays **in order**. A network error or rate limit pauses it; a failed operation holds the ones behind it (backoff, then retry); a permanent rejection (4xx other than 404/429) is dropped and the record refreshed from the server. The exception is the create of an item made on this device: the item stays (`_syncStatus: 'rejected'`, `_rejection` holds the server's reason), the operations queued against it are dropped, `not-saved-changed` is emitted and the UI lists it as "Not saved" with Retry and Discard. Edits to it are kept locally and travel with Retry.
3. The server's answer to create, move, copy, promote, demote and restore is authoritative and merged back (names it chose, paths), except for fields later queued operations still push. Copy, promote, demote and restore also change the device's copy when queued; a permanent rejection rolls that back by refreshing every record the operation names (its ids, the promoted folder, the demoted page, the temporary copies).

Document patches (pages, whiteboards, bases) carry `base`, the server version (`updated` in ms) the push was made against. A `409` means another device's change landed between the freshness check and the push: the engine fetches the document, merges it, and sends again (up to three rounds, then the queue backs off).

Page documents push as block patches, whiteboards as element patches, a base's schema and views as keyed patches (`PATCH /api/items/{id}/basedoc`: the fields and views that changed since the last sync), a task list's document with its fields. A queued offline edit needs no queue entry of its own: the diff against the last synced document is taken when the operation replays. A 403 (a locked view) discards the device's change to the document and says so, since retrying cannot help. Metadata goes through a record update. Structural operations (move, copy, promote, demote, trash, restore) are operations of their own, never field edits. A move is always sent with `conflict: 'suffix'`.

## Merging

- **Fields:** per-field last-writer-wins (`crdt.ts`). The field lists come from the type registry (`getCrdtFields`), `parent` is merged too. Everything else on an item (path, size, counters, excerpt) is the server's.
- **Pages:** block by block (`blockMerge.ts`), table rows individually, deletions as tombstones.
- **Whiteboards:** element by element with the server's rule: higher `version`, then lower `versionNonce` (`whiteboardMerge.ts`).
- **Bases (`doc`):** key by key (`baseDocMerge.ts`, the server's rules from `backend/internal/patch/basedoc.go`): the device's changes since the last sync are laid onto the server's document, so edits to different fields or views both survive, the same key goes to the later arrival, a deleted field or view never comes back, the field and view orders keep the sender's order and append other ids, `autoSeq` only grows. Rows merge per cell (`sync/bases`).
- **Task lists (`doc`):** one value, newer side wins.

Rules that keep edits from being lost (each has tests; see `engine/itemMerge.ts`, `engine/docMerge.ts`, `engine/recordLocks.ts`):

1. A server value equal to the **base** the device last saw did not change there, so it cannot beat a newer local edit. Stamping every field and block with the record's save time would let one device's rename overwrite another's pending color change.
2. Blocks the server dropped since the last sync are tombstoned instead of being resurrected by a device that still has them.
3. After a merge the server's document is the new sync base.
4. Realtime echo handling uses **versions**, not a time window: events for a record wait behind the device's own operation for it, then an event whose version is one this device wrote (or has already merged) is skipped. A genuine change arriving right after a push is kept. A load that runs while events arrive does not merge a fetched version older than one the device merged or wrote, and delta fetches reach 2 s before the last sync point (server times), so a record committed late is not skipped.
5. `fetchedAt` is the server's `updated`, unchanged.
6. The queue is strictly ordered: an operation waiting out a retry delay blocks the ones behind it.

## Asset upload queue (`uploadQueue.ts`)

`addAsset(file)` hashes the bytes (SHA-256), stores them in `uploadQueue` and returns `asset:<sha>` at once. A worker uploads due assets to `POST /api/blobs` (workspace field first) when online and retries with backoff. `resolveAssetUrl(sha)` returns a blob URL while the asset is queued, otherwise the server URL with a download token (tokens are fetched in batches of up to 200 and cached until a minute before they expire); `null` when neither is available.

## Files on their way to Drive

The same table holds the files of an upload that is running, so a reload carries on where it was: `noteDriveFiles` writes a row per picked file, `queueDriveFile` adds its bytes, `claimDriveFiles` takes over the rows of tabs that are gone, and `removeQueuedDriveFiles` drops the finished ones. Rows belong to the tab that uploads them (`owner`). The upload manager (`features/drive/upload`) decides what is sent and when. `folderReady` waits for a folder made on this device to reach the server, because a file cannot be uploaded into a folder the server does not know.

## Known gaps

- Trash, restore, move, copy, promote and demote are SQL statements on the server: they send no per-item realtime events and (trash, restore) do not touch `updated`. Open tabs learn of them through the workspace's structure signal (`folders/structure:<workspace>`), which reloads the sync set one second after the last signal; the id reconcile of that load drops trashed items and fetches restored or copied ones.
