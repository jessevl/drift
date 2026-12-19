# Presence

Who has an item open, and where their pointer or cursor is. Nothing is stored: presence lives for a few seconds in each viewer's memory.

## `POST /api/items/{id}/presence`

Announces that this tab has the item open and optionally says where its pointer or cursor is. Body:

```json
{ "from": "<tab id>", "x": 10.5, "y": -4, "tool": "pointer", "state": { "anchor": 3, "head": 5 }, "leave": false }
```

- `from` is required: a random id per browser tab, up to 64 characters, so a client skips its own message and a user's second tab counts as a separate peer.
- `x`, `y` (at most 1e7 in size) and `tool` (up to 24 characters) are the pointer of a whiteboard; all optional. A message without a `tool` only says "I am here".
- `state` is an optional JSON object of at most 1 KiB that the editor defines (a text cursor, a selection). The server relays it and does not read it. Anything but an object is `400`.
- `leave: true` says this tab closed the item. A leave is never throttled.
- Any item except folders (`400` for a folder). Members only (`401` without a session, `403` for non-members, `404` for an unknown or trashed item).
- At most five accepted messages per second per user and item; the rest answer `429` with `Retry-After: 1` and are dropped (the next message replaces them). The throttle is the only state.
- `204` on success. The server sends `{"from", "user", "name", "x", "y", "tool", "state", "leave"}` as a realtime message on the topic `presence/<itemId>` to clients subscribed to it whose signed-in user belongs to the item's workspace, the sender's own tabs included (they skip it by `from`).

## Editing presence (document editor)

The same channel carries who has which file open in the document editor, for a whole workspace instead of one item: topic `presence/office:<workspaceId>`, messages `{"item", "user", "name", "editing"}`, sent by the server (not by a client POST) when the editor takes a file's lock, on its heartbeat and when it releases the lock. Members only. The contract is in [office.md](office.md).

## Client behavior

`src/sync/presence` keeps one session per item and browser tab. It announces the person when an item opens, repeats every 4 s while the tab is visible, answers a newcomer at once, sends `leave` when the item closes, the tab is hidden or the page goes away, and drops a peer that was silent for 12 s. Pointers and state are sent at most every 220 ms (the first of an interval at once, the latest at its end).

## `lastEditedBy`

Every item carries `lastEditedBy`, the user who last changed its content or name. The server writes it (a client value is ignored): on create, on a rename, on a change to `doc`, on a new file version or replaced upload, on a row batch or import in a base, and on a task write in a task list. Metadata changes (color, tags, icon, cover, order, move, trash) do not touch it. It is in listings and realtime payloads, `''` when nobody is recorded. A task write updates the list's `lastEditedBy` with SQL and does not raise an item event.
