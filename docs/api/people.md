# People and faces

Faces are found on the server, grouped into people, and never leave it. People is **off by default** and turned on per workspace by the **workspace owner**; members are told once. Turning it off deletes every face, embedding and person of the workspace. Face data is not synced to devices, is left out of the workspace export, and is purged with its photo.

Every endpoint needs a signed-in user and starts with `workspaces.RequireMember` (`?workspace=` on every call; `403` for non-members). Reading and naming people is open to every member; only the workspace owner changes the settings. While People is off, every endpoint but the settings answers `409 {"message": "People is off in this workspace"}`.

## Objects

```jsonc
// Person
{ "id": "…", "name": "Ana",            // "" for a suggested group
  "hidden": false, "faceCount": 3412,   // faces assigned to the person (about one per photo)
  "coverFace": "…", "cover": "/api/faces/…/thumb?workspace=…&t=…" }  // "" when the person has no face left

// Face
{ "id": "…", "item": "…",
  "box": { "x": 0.31, "y": 0.18, "w": 0.12, "h": 0.17 },  // fractions of the upright photo
  "person": "…", "personName": "Ana",   // "" when unassigned
  "assignedBy": "auto" | "user" | "cluster" | "",
  "suggested": { "id": "…", "name": "Ana", "score": 0.38 },  // optional: an uncertain match waiting for review
  "manual": false,                      // drawn by hand with "Tag someone" (no embedding)
  "thumb": "/api/faces/…/thumb?workspace=…&t=…" }
```

`thumb` and `cover` are ready-to-use image addresses: they carry a token (minted for the caller, valid for an hour, the same for the whole hour so the browser cache works), so an `<img>` needs no header.

## Settings

### `GET /api/people/settings?workspace=`

`200 {"enabled", "nightOnly", "paused", "canManage", "notice", "compass", "progress": {"analysed", "total"}, "status", "purging"}`. `status` (while People is on) is the honest state: `{"state": "no-compass"|"analysing"|"waiting"|"paused"|"done"|"idle", "analysed", "total", "faces", "until"?}`; `waiting` means a scan is queued for the night because Only at night is on (`until` is when it starts, RFC 3339).

- `canManage`: the caller is the workspace owner.
- `notice`: true once for a member (not the owner) after People was turned on; `POST /api/people/notice` dismisses it.
- `compass`: Compass answers and lists `faces` in its capabilities ([compass.md](compass.md)). Without it People cannot find new faces (`no-compass`); the people, names and faces already found stay browsable.
- `progress`: photos of the workspace that were analysed, and all its photos.
- `purging`: a turn-off is still deleting.

### `PATCH /api/people/settings?workspace=`

Workspace owner only (`403` otherwise). Body: any of `{"enabled": bool, "nightOnly": bool, "paused": bool}`. Turning it on queues the scan of every photo (newest first); turning it off queues `faces-purge`, which deletes every face, embedding, person and answer of the workspace. Answers with the settings. Defaults when first turned on: `nightOnly: false`, `paused: false`. Turning it on, Compass becoming available or switching Only at night off moves a scan that waits for the night to now (the queue otherwise keeps the old time).

## `POST /api/people/analyse-now`

Workspace owner only (`403`); `409` while People is off or paused, or `409 {"message": "People needs Compass"}` without Compass. Runs the scan right away even with Only at night on; the run (and its continuations) ignores the night window, then the setting applies again. Answers with the settings. One run walks every unanalysed photo (newest first, slices of two minutes that queue their own continuation).

### `POST /api/people/notice?workspace=`

Marks the one-time notice as read for the caller. `204`.

## People

### `GET /api/people?workspace=[&hidden=1]`

`200 {"people": [Person], "suggested": [Person], "hiddenCount", "reviewCount", "progress": {"analysed", "total"}}`. `people` are named and not hidden, most faces first; `suggested` are unnamed groups of three faces or more, not hidden, most faces first. With `hidden=1` the answer adds `"hidden": [Person]`.

### `GET /api/people/{id}?workspace=`

`200 {"person": Person, "oftenWith": [{"id", "name", "cover", "count"}]}`: up to eight named people who share the most photos with this one. `404` for an unknown id.

### `PATCH /api/people/{id}?workspace=`

Body: any of `{"name": "Ana", "hidden": bool, "coverFace": "<face id of this person>"}`. A name is trimmed, 1 to 80 characters; naming a suggested group makes it a person. `409 {"data": {"conflict": "<id>"}}` when another person already has the name (ignoring case): merge instead. Answers the Person.

### `POST /api/people/merge?workspace=`

Body `{"into": "<id>", "from": ["<id>", …]}` (up to 100). Every face of `from` moves to `into` as confirmed by the user, the `from` people are deleted, and `into` keeps its name (or takes the first name among `from` when it had none). Answers the Person.

### `POST /api/people/hide?workspace=`

Body `{"ids": ["…"], "hidden": true}`. Hides (or shows) several people at once. `204`.

### `DELETE /api/people/{id}?workspace=`

Removes the person. Their faces become unassigned and remember "not this person", so the grouping can suggest them again but never back into a person they were taken from. `204`.

## Faces

### `GET /api/faces?workspace=&item=`

`200 {"faces": [Face]}`: the faces of one photo, left to right.

### `GET /api/faces?workspace=&unassigned=1[&limit=60][&after=<cursor>]`

"Not yet named": the faces that belong to nobody yet (detected and hand-drawn, not in the trash), best quality first, then newest, in keyset pages (`limit` 1 to 200, default 60; invalid values `400`). `200 {"faces": [Face], "next": "<cursor>"|"", "total"?: n}`: pass `next` as `after` for the following page; `total` (all unassigned faces) comes with the first page only. Read from `idx_faces_unassigned` without sorting. A face leaves the list when it is named, confirmed, assigned or filed as not a face.

### `POST /api/faces?workspace=`

"Tag someone": a box drawn by hand. Body `{"item", "box": {"x", "y", "w", "h"}, "person"?: "<id>", "name"?: "Ana"}` (`name` picks the person with that name or creates one). Box values are fractions in 0..1 with a size of at least 0.01. Answers `201` with the Face.

### `PATCH /api/faces/{id}?workspace=`

One of:

- `{"person": "<id>"}`: this face is that person (confirmed: it never moves again);
- `{"person": ""}`: this face is nobody I name;
- `{"name": "Ana"}`: this face is the person called Ana (created when there is none);
- `{"reject": "<id>"}`: not this person (stored; the face leaves the person or the suggestion);
- `{"skip": true}`: ask again later (moves to the end of the review queue);
- `{"hide": true}`: "Not a face": the face is filed under a hidden, unnamed person (created on first use; it appears under Show hidden people and can be shown again).

Answers the Face. A person's `faceCount` changes by the delta of each move. `person` (other than "") and `name` also queue the `faces-learn` job (see Jobs); so do `POST /api/faces` with a person, a rename that names a group, and a merge.

### `DELETE /api/faces/{id}?workspace=`

Only for faces drawn by hand; `400` for detected ones (answer `{"person": ""}` instead). `204`.

### `GET /api/faces/{id}/thumb?workspace=&t=`

A square JPEG crop of the face (with some margin) cut from the photo's 768 px variant. Authenticated by the token in `t` or by the request's sign-in. `Cache-Control: private, max-age=31536000, immutable` because a face's box never changes. `404` when the photo has no variant.

## Review

### `GET /api/people/review?workspace=[&limit=20]`

`200 {"total", "items": [{"face": Face, "item": {"id", "name", "takenLocal", "thumbs", "thumbHash", "meta": {"width", "height"}}, "person": Person, "refs": ["<thumb>", …]}]}`: uncertain matches (close to a named person, not close enough to be added automatically), most likely first, skipped ones last. `refs` are up to five confirmed faces of the person. Answer each with `PATCH /api/faces/{id}`: `{"person": "<id>"}` (Yes), `{"reject": "<id>"}` (No), `{"skip": true}` (Skip).

## Timeline and smart albums

- `GET /api/media?workspace=&person=<id>` is the timeline of one person (see [items.md](items.md)).
- Smart folders and albums have a `person` field (`person is Ana`, `person is any of Ana, Ben`), matched by name; search accepts `person:Ana`.

## Jobs

| Job | When | What |
| --- | --- | --- |
| `faces` | after `thumbnail` for a photo, and a per-workspace scan when People is turned on or Compass becomes available (it answers after it did not, or the features it offers change, as when its face models finish loading) | Sends the 768 px variant to Compass (`POST /v1/faces`, `X-Priority: later`, with `image_embedding=1` while picture search is on, so the same call gives the photo's picture vector), which finds the faces (YuNet), aligns and embeds each (SFace, 128 numbers); Drift then matches it with the people (see Matching). Priority low, one at a time. Respects Pause and Only at night (01:00–06:00 server time, off by default). A busy, loading or unreachable Compass ends the scan, or for an upload's step queues the scan, five minutes later. A photo that fails on its own (Compass rejects it, a model error, an answer or a stored file that cannot be read) is recorded in `ai_failures` and the scan moves on; it is passed over once it failed three times at its current version, or at once when Compass rejected it, and tried again when a new version comes. |
| `faces-cluster` | when a scan ends with new faces, two minutes after an upload's faces step finds faces (one run per batch), after 500 new faces in a long scan, five seconds after a person was removed, two minutes after the server starts, and nightly at 04:15. Where a run takes long, the one after an upload waits ten times as long as the last run took | Sorts every face into people again (see Grouping), then offers the faces that are left as `faces-learn` does. |
| `faces-learn` | five seconds after a face was named, confirmed or merged, or a group was named (the pending job is unique per workspace, so a burst of answers shares one run) | Matches every unassigned face with the people again (see Matching). A question that no longer makes sense leaves the review queue. It skips the pairwise grouping, so it takes about as long as one pass over the unassigned faces. Then it announces the change on the realtime topic `folders/people:<workspace>` (data `{"folder", "changed"}`), which open People pages answer by reloading; `faces-cluster` announces on it too. |
| `faces-purge` | People turned off | Deletes the workspace's faces, people, scan marks, failure marks and notices. |

### Matching

An unassigned face is compared with the centre of every person, which is the average of the faces a person confirmed or named. Faces the machine added do not count, so a wrong one cannot pull the centre toward somebody else. The face is added to a named person (`assignedBy: "auto"`) when all of this holds:

- the cosine similarity is at least 0.5 and the face's quality at least 0.4;
- it is at least 0.05 closer to them than to anyone else, the suggested, unnamed people included;
- they are not in the photo already: one person is in a photo once, and of two faces that match, the closer one gets the name.

From 0.36 on, a face joins the review queue ("Is this Ana?") instead, unless an unnamed person is clearly closer or the person is in the photo already.

### Grouping

The grouping starts with the closest pairs of faces and joins two groups only when they fit as a whole:

- the average similarity over all their pairs is at least 0.33, and at least 0.7 times the average within each group of four faces or more;
- they do not appear in the same photos, save one in twenty (a mirror, a collage). People who are pictured together are different people, however alike they look;
- they are not two confirmed people, and the user did not say one is not the other. Joining a confirmed person also takes a similarity of 0.5 with the faces that were confirmed.

Only the user's answers are fixed: confirmed faces never move, rejections are kept and merges stay merged. Everything the machine decided is decided again, so faces that were given to the wrong person leave again. A named person keeps the group that holds most of their faces, and other faces under that name unless they appear in the same photos, are nothing like the rest, or the machine had added them on its own and they do not match. Groups of three faces or more that are nobody yet become suggested people.

The photos are what tells relatives apart who look alike, young children above all. Relatives who are never pictured together can still end up in one group: name or reject a few faces, or remove the person, and the next run sorts them again.

The models run in Compass: YuNet (2023mar) and SFace (2021dec) from OpenCV Zoo. `faces/parity_test.go` checks a running Compass against known boxes and embeddings of fixed photos, so stored and new faces stay comparable. Drift holds no face models of its own.
