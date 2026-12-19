# Patch and Realtime API

Implemented in `backend/internal/patch` and `backend/internal/realtime`. All endpoints need a signed-in user who is a member of the item's workspace (401 / 403). Trashed items are rejected with 400.

## Base version (all three patch endpoints)

Every patch body (`/patch`, `/elements`, `/basedoc`) may carry `"base": <ms>`, the item's `updated` in Unix milliseconds as the sender last saw it. If the item has been saved since (`updated` is later), nothing is applied and the answer is `409` with `{"status": 409, "message": "The item changed since the base version; fetch it, merge and send again", "data": {"updated": "<current updated>", "version": <ms>}}`. This closes the race where another device's change lands between the sender's freshness check and its patch: the sender fetches the document, merges it into its own and sends again, instead of finding out when the realtime event arrives. A missing or `0` base is not checked. Any save of the item moves `updated` (a rename, a thumbnail), so a `409` can also mean only that; the merge then finds nothing to change.

## `PATCH /api/items/{id}/patch` (pages only)

Body (every key optional):

```json
{
  "blocks": { "<blockId>": { "type": "...", "value": [], "meta": { "order": 0 } },
              "<tableId>:row:<rowId>": { "id": "<rowId>", "children": [] },
              "<tableId>:meta": { "...": "table props" } },
  "deleted": ["<blockId>", "<tableId>:row:<rowId>"],
  "blockOrders": { "<blockId>": 3 }
}
```

Order of application: `blocks` (table parts are merged into their table block, a missing table is ignored), then `blockOrders` (sets `meta.order`), then `deleted`. The server re-derives `docText`, `excerpt`, `previewStructured`, `item_assets` and the size counters in the same transaction as the save. Page metadata (name, icon, ...) is not part of the patch; use a record update.

Response `200`: the item without `doc`, `docText` and `previewStructured`. `400` for a non-page item, a malformed patch or a result that is not a valid page document.

## `PATCH /api/items/{id}/basedoc` (bases only)

Keyed merge of a base's schema and views: only the fields and views the sender changed, so concurrent edits to different keys both survive. Contract, merge rules and the view-lock errors are in [bases.md](bases.md#the-schema-keyed-patches-and-view-locks).

## `GET /api/items/{id}/blocks?ids=a,b,c`

Pages only. Up to 500 ids. Response `200`: `{"blocks": {"<id>": {...}}}`; unknown ids are left out.

## `PATCH /api/items/{id}/elements` (whiteboards only)

Body: `{"elements": {"<id>": <element>}, "deleted": ["<id>"], "appState": {...}, "files": {"<fileId>": {"asset": "asset:<sha256>", ...}}}`.

Merge per element (Excalidraw's reconcile rule): the higher `version` wins; on equal versions the lower `versionNonce` wins; equal on both keeps the stored element. The result does not depend on the order patches arrive in. `deleted` turns a stored element into a tombstone (`isDeleted: true`, version kept); an unknown id becomes a bare tombstone with version 0. Clients that track versions should send tombstones as elements with a bumped version, which merge order-independently. `appState`, when sent, replaces the stored one. `files` adds images: a file is immutable (its id is a hash of its content), so an id the board already has is kept, new ids are added, and a patch never removes one (an element deleted on one device may come back through an undo on another). Response as for pages.

## Realtime

PocketBase's `items/*` and `items/<id>` topics, with these changes to every message:

- `doc`, `docText` and `previewStructured` are removed.
- Messages for `type = 'file'` and for folders with `nativeCount = 0` are not delivered. The folder event below replaces them.
- For a page patch, the message of the patched item also has `changedBlockIds` (fetch them with `/blocks`), `deletedBlocks` and `blockOrders`. These are only present while the patch is fresh (about 2 s); a client that sees an update to an open page without them re-fetches the item.
- A task write changes its list's `lastEditedBy` with SQL (and not `updated`); the list's record is announced as an `update` message (read when the batch flushes, `realtime.NotifyRecords`), at most every 250 ms per list, so a burst of task edits sends one.

### Folder events

Subscribe to `folders/<folderId>`, or `folders/root:<workspaceId>` for the workspace root. At most every 250 ms, one message per folder that had a change in its direct contents (create, rename, move in or out, trash, restore, update):

```json
{ "folder": "<folderId or root:<workspaceId>>", "changed": 17 }
```

`changed` is the number of changes since the last message. Only clients signed in as members of the folder's workspace receive them; anonymous clients and members of other workspaces receive nothing. The message name equals the subscription string.

### Structure signal

Subscribe to `folders/structure:<workspaceId>`. The items endpoints that write with SQL (move, copy, trash, restore, promote, demote) send no per-item events; each of them also raises this signal, on the same 250 ms batching and membership check as folder events (`{"folder": "structure:<workspaceId>", "changed": n}`). A client that keeps a sync set reloads it (delta plus id reconcile) when the signal arrives. Purge and empty-trash do not raise it.

### Comments and notifications

`comments/<baseId>` carries `{base, row, action: "added" | "changed" | "deleted"}` when a comment of a record of the base changes, to members of the base's workspace; open record panels reload the thread and the comment badges reload their counts. `notifications/<userId>` carries `{workspace, action: "new" | "read"}` to that user's own connections only; the inbox reloads. Neither carries content. See [bases.md](bases.md) (Comments) and [notifications.md](notifications.md).
