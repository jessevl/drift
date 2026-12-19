# Home, per-user state, activity, backlinks, trash listing

Implemented in `backend/internal/items` (`state.go`, `suggested.go`, `panels.go`) and `backend/internal/activity`. Every endpoint needs a signed-in user who is a member of the workspace (401 / 403). Item rows are the listing shape (no `doc`). A page inside a page folder is shown as the folder, in every list here.

## `POST /api/items/{id}/state`

Body: any of `{"starred": bool, "opened": true}`; an empty body is 400. `opened` sets `lastOpened` to now (the client sends it at most once per item per minute). The row is created on first use. Trashed items are 404. Response: `{item, starred, offline, lastOpened}`.

## `GET /api/me/recent|starred?workspace=&limit=`

`limit` defaults to 20, at most 100. Response `{items: [Item & {lastOpened, location}]}`; `location` is the folder path the item lives in (`"Docs / Money"`, `""` for the workspace root). `recent` is ordered by `lastOpened`, newest first; `starred` by the time the state changed, newest first. Trashed and hidden items are left out.

## `GET /api/me/suggested?workspace=&limit=&today=YYYY-MM-DD`

"Jump back in". Response `{items: [{item, reason, at, actor?, actorName?, count?}]}`, due-today lists first and then newest first, one entry per item (the first source that names it wins, in this order):

| `reason` | Source | Extra |
| --- | --- | --- |
| `due_today` | Task lists with open tasks due on `today` (needs `today`) | `count` of tasks |
| `added_by` | Items other people created in the last 14 days (activity log) | `actor`, `actorName` |
| `edited_by` | Items you opened that someone else changed since | `actor`, `actorName` |
| `you_edited` | Items you opened and then changed | |
| `you_opened` | Items you opened and nobody changed since | |

`shared_by` is reserved; nothing produces it yet.

## `GET /api/items/{id}/backlinks`

Live items whose document links to or embeds the item (from `item_links`), newest first, at most 50: `{items: [Item]}`. `except=<item id>` leaves out that item's own links (before a page inside a page folder is folded into the folder): the page editor asks it whether anything but the open page still references an embed it removed, to offer "Delete file too".

## `GET /api/tasks/{id}/backlinks`

Live items whose document mentions the task with an `@` task link (an `internal-link` element with `props.taskId`; the id is stored in `item_links.target` like an item id), newest first, at most 50: `{items: [Item]}`. 404 for an unknown task, 403 for a non-member. Shown as "Mentioned in" on the task's Details tab.

## `GET /api/trash?workspace=&limit=&cursor=&dir=`

The roots of the workspace's trash, a page at a time (`dir=desc`, the default, lists the newest delete first; `dir=asc` lists the item deleted longest ago first, which is the one that expires soonest, and the Trash view reads only its first page and the following ones as the list scrolls; any other `dir` is 400): `{items: [Item & {deleted, location, locationId, deletedBy, deletedByName}], nextCursor}`. `limit` defaults to 200 (at most 500); `cursor` is the previous `nextCursor`. `location` is the folder path the item was deleted from (`"Docs / Inner"`, `""` for the workspace root); `locationId` the folder it returns to (restore falls back to the root when that folder is gone). `deletedBy` is the user who deleted the root (`updatedBy` is set on delete; a trashed item cannot be edited, so it stays). A trashed page folder is one row, like in the drive. Both directions are served by `idx_items_trash_roots` with no sort pass (plan test in `backend/migrations/plans_test.go`), so a root with 100,000 trashed descendants costs the same as an empty trash.

## Activity

`GET /api/items/{id}/activity` and `GET /api/workspaces/{id}/activity`, both with `?limit=` (default 30, at most 100) and `?cursor=`; the item feed also takes `?task=<taskId>`, which keeps only the rows of that task (the side panel of a task reads its own log this way, however busy the list is). Response `{items: [{id, item, actor, actorName, action, data, created}], nextCursor}`, newest first.

`action` is one of `created`, `renamed`, `moved`, `deleted`, `restored`, `versioned` (a new file version), `edited` (one person's editing session on a page), `shared`, `link_opened`, `downloaded_via_link` or `file_request_received`. `data` is `{name, type, parent, count, names, last, to?, from?}`. A restore of a page to an earlier version (`data.version` set) never joins a burst: the same person restoring the same page again within 60 s updates that row (its `version` and `last`), so it stays one restore with `count` 1.

**Bursts are combined.** The same actor doing the same action under the same parent within 60 seconds of the previous event of the burst updates one row (`count` grows, `names` keeps the first three names, `type` is cleared when the types differ). A combined row belongs to the parent folder (`item` = parent id; `""` at the root), so it shows in the workspace feed and the folder's own feed but not in each item's feed. Single events belong to their item.

Only people's actions are logged: writes without an actor (starter content, server imports), hidden items and system folders are skipped. Entries older than 180 days are deleted daily (`drift_activity_prune`, 03:50).

## Task activity

Changes to tasks are logged in the same activity log, written by the request hooks of the `tasks` collection (`backend/internal/items/taskactivity.go`, `backend/internal/activity/tasks.go`). A task row belongs to its list: `item` is the `.dtasks` id, so it appears in `GET /api/items/{listId}/activity` (the task list's side panel, usually with `limit=50`) and in the workspace feed.

`action` is `task_created`, `task_completed`, `task_reopened`, `task_moved` (list or section), `task_due`, `task_assigned`, `task_priority` (High, Medium, Low, or `""` when cleared) or `task_deleted`. `data` is `{task, title, list, steps, to, tos, count: 1}`: `list` is the list's name, `to` the new section name, due date (`""` clears it; with a time of day, `"2026-10-19 10:00"`), assignee name or priority, `steps` the kinds of change merged into the row, in order, and `tos` the value each kind with one (`task_moved`, `task_due`, `task_assigned`, `task_priority`) last set, so a merged row can name every change ("added, completed and reopened “Milk”, then set due Fri 18 Dec").

**Coalescing.** The same person changing the same task within 10 minutes of their last change updates one row instead of adding one: `action` becomes the latest kind, `steps` gains the kind, `created` moves to now (the window slides). Plain edits (title, notes, priority) are not logged; neither are writes without a signed-in person or server-side cascades (a deleted list takes its tasks silently). A move to another list is logged in the destination list.

**Index.** `idx_activity_item` is on `(item, created, id)`, so a feed page and the coalescing lookup are index searches with no sort; a query-plan test asserts it. Nothing is counted on write.

## Available offline

The mark is `user_item_state.offline`, kept per user next to the star, so it raises no realtime event. `POST /api/items/{id}/state` takes `{"offline": bool}` (alone or with the other flags) and answers with `offline` in the row. Only files and folders can be marked (400 for pages, task lists, whiteboards and page folders: those are synced anyway).

`GET /api/me/offline?workspace=&limit=` lists the marked items like the other `/api/me` lists (`{items: [Item & {lastOpened, location}]}`), by name.

`GET /api/items/{id}/offline-files?limit=&cursor=` lists the live, visible files an item covers: the file itself, or every file below a folder, at any depth. Response `{files: [{id, name, path, size, mime, updated, sha}], nextCursor}`; `sha` is the hash to request from `GET /api/blobs/{sha}`. A folder is walked by the `(workspace, path)` index and paged by `(path, id)`; `limit` defaults to 200 (at most 500). Files without a current version (an upload in flight) are left out; a trashed item is 404. A device lists the marked items, lists each one's files, downloads the blobs it lacks and drops the ones no mark covers any more.

## Workspace activity filters

`GET /api/workspaces/{id}/activity` also takes `action` (comma-separated: `created`, `renamed`, `moved`, `deleted`, `restored`, `versioned`) and `actor` (comma-separated user ids); both narrow the feed before paging.
