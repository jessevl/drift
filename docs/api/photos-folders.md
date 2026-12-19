# Photos folders

Which folders the Photos section shows. The setting is per workspace and is stored as a list of folder ids; each folder counts with its whole subtree. Nothing chosen (or only deleted folders) means the workspace's root folder named "Photos", in any case.

Both calls take `?workspace=<id>` and start with `workspaces.RequireMember`.

## `GET /api/photos/folders`

Any member. `Cache-Control: no-store`.

```json
{
  "folders": [{ "id": "k3j2…", "name": "Photos", "path": "Drive" }],
  "isDefault": true,
  "canManage": true
}
```

- `folders`: the live folders Photos shows, in the order chosen; `path` is where the folder sits, for people (`Drive` at the root, `Drive / Archive` below it). Empty when nothing is chosen and the workspace has no Photos folder.
- `isDefault`: nothing live is chosen, so `folders` is the root Photos folder (or empty).
- `canManage`: the caller is the workspace owner.

## `PUT /api/photos/folders`

Workspace owner only (403 otherwise, like People). Body: `{ "folders": ["id", …] }`; an empty list returns to the default. At most 50 ids, duplicates are dropped, every id must be a live folder of the workspace (404 otherwise). Answers like GET.

Saving resolves the folders into path prefixes and rebuilds the workspace's `media_months` once, in one transaction; builds the memories again; bumps the media revision (cached summaries); and publishes `{ "workspace": id }` on the realtime topic `photos/<workspace>` to the members' connections.

## What the scope covers

Covered: `GET /api/media` (every filter), `/api/media/summary`, `/api/media/places`, `/api/media/place`, `/api/media/geo`, `/api/media/geo/places`, `/api/memories` and the memories' generation, `/api/people`, a person's page and its photos, `GET /api/faces?unassigned=1`. Not covered: album contents, `/api/duplicates`, folder listings, search. The month counters hold the same numbers as the scoped timeline after every write (moves into or out of a Photos folder, trash, restore, delete) because their triggers read the same prefixes.

The server keeps the prefixes in step when a folder it depends on changes: a root folder created, renamed, moved or trashed (the default), and a chosen folder, or one above it, moved, trashed or restored.
