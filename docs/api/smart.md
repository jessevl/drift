# Smart Folders API

Implemented in `backend/internal/smart` (the rule document, validation, the rule sentence) and `backend/internal/smart/engine` (compiler, evaluation, endpoints). A smart folder is an item of type `smart` (`.dsmart`): it stores rules, never results. All endpoints need a signed-in user who is a member of the workspace (401 / 403). Results are always computed for the requesting user.

## The item

| | |
| --- | --- |
| `type` | `smart`, extension `.dsmart`, MIME `application/vnd.planneer.smart+json`, package format `drift/smart` version 1 (`manifest.json` and `doc.json`, no assets) |
| `doc` | the rule document below; validated on every create and update (400 on violation) |
| `excerpt` | the rule sentence ("Tasks and files · due in the next 14 days · in House"), written by the same hook; it feeds search and the Drive row subtitle |
| children | none; a smart folder cannot be created or moved into a page folder |

Items are created and updated through the normal record API. A bad `.dsmart` upload becomes a plain file with a warning, like any native type.

### Rule document

```json
{ "version": 1,
  "show": ["file", "page"],
  "scope": { "kind": "workspace" },
  "root": { "op": "all", "rules": [ { "field": "modified", "op": "in_last", "value": { "n": 14, "unit": "days" } } ] },
  "display": { "view": "list", "groupBy": "none", "sortBy": "modified", "sortDir": "desc" },
  "placement": { "sidebar": true, "rail": false, "home": false, "today": false, "badge": "quiet" } }
```

- `show`: any of `file`, `page`, `board`, `photo`, `folder`; empty shows everything. `file` is every uploaded file; `photo` is the image and video files among them. `["row"]` shows records of bases instead (on its own, never with another kind; empty `show` never includes records); see Records below.
- `scope`: `{"kind":"workspace"}` or `{"kind":"folder","folder":"<id>","subtree":true|false}`. In a `location` value or a scope, the folder `"root"` stands for the workspace root (with `subtree: false`: the items directly in it).
- `root`: a group `{op: "all" | "any", rules: [rule | group]}`; a node with a `rules` key is a group. Depth at most 2.
- `display.groupBy` is `none`, `kind`, `folder`, `due` (records only) or `day`; `sortBy` is `due` (records only), `modified`, `created`, `name`, `size` or `taken`. `placement` is the default for new viewers; each user's own choice lives in `users.preferences.smart[<itemId>]`.

Limits: the document is at most 20 KB, 40 rules, 2 levels, 50 values per list, 200 characters per text value. Unknown fields, operators and keys are rejected, never dropped, so a typo cannot become "match everything".

### Fields

The catalog is `shared/smart-fields.json` (generated into Go and TypeScript by `make gen`). A rule whose field does not apply to a shown kind makes that kind not match, unless it sits in an `any` group next to a rule that does apply.

| Field | Applies to | Operators (value) |
| --- | --- | --- |
| `kind` | files, photos, folders | `is`, `is_not` (list of: pdf, image, video, audio, document, slides, text, sheet, archive, code, shortcut, other, folder, page, tasks, whiteboard, smart) |
| `name` | all | `contains`, `starts_with`, `is` (text; 3+ characters use the trigram index) |
| `text` | all | `contains` (words; document text) |
| `tag` | all | `has_any`, `has_all`, `has_none` (list of tags), `has_no_tags` |
| `person` | all (`modified_by` items only; `in_photo` photos only) | `created_by`, `not_created_by`, `modified_by`, `not_modified_by` (list of user ids or `me`); `in_photo`, `not_in_photo` (a person's name from People, text, matched ignoring case; server-only) |
| `modified`, `created` | all | date operators |
| `taken` | photos | date operators |
| `opened` | items | `within`, `older_than` (duration; opened at all), `never` |
| `starred` | items | `is`, `is_not` (boolean) |
| `location` | all | `in`, `not_in` (`{folder, subtree}`) |
| `size` | files, photos | `greater_than`, `less_than` (bytes), `between` (`{min, max}`) |
| `place` | photos | `near` (`{lat, lon, radiusKm, label?}`), `any` (has a location, no value) |
| `screenshot` | photos | `is`, `is_not` (boolean; images the extraction marked as screenshots) |
| `base` | records | `is`, `is_not` (list of base item ids) |
| `cell_person` | records | `is`, `is_not` (list of user ids or `me`), `is_empty`; reads a member, created-by or last-edited-by field |
| `cell_date` | records | date operators, `is_overdue` (before today), `is_empty`; reads a date, created-time or last-edited-time field |
| `cell_option` | records | `is`, `is_not` (an option's name, matched ignoring case), `is_empty`; reads a select, status or multi-select field |
| `cell_checkbox` | records | `is_checked`, `is_unchecked` |
| `cell_text` | records | `contains` (text), `is_empty`; reads a text, long-text, URL, email or phone field |

Date operators: `is_today`, `is_this_week` (Monday start unless `users.preferences.weekStart` is `"sunday"`), `is_this_month`, `in_next`, `in_last`, `older_than` (`{n, unit: days|weeks|months}`), `before`, `after`, `on` (`{date: "YYYY-MM-DD"}`), `between` (`{from, to}`). Relative dates resolve in the requesting user's time zone (`users.timezone`) when the query runs; task due dates are local date strings, item dates are UTC and compared at the user's day boundaries. `in_next 14 days` runs from today through the 14th day ahead.

Semantics: a missing value never matches a positive operator and always matches a negative one ("tag has none of" matches untagged items); `me` is the requester; a rule that points at a deleted folder evaluates to no match for both `in` and `not in`; trashed and hidden items never match.

### Records

A smart folder with `"show": ["row"]` lists records of the bases in its scope ("Every row assigned to me that is due this week, across bases"). Rules on `cell_*` fields carry `"column"`: the name of the base field they read, matched per base ignoring case among the fields of the right family (`{"field": "cell_date", "column": "Due", "op": "is_this_week"}`); `column` is required on those fields and refused on the others. `name` reads the primary field; `created` and `modified` the row's times; `base` picks bases. A rule whose field a base lacks is false in that base; a rule on a field that does not apply to records (tags, size, ...) is false.

Evaluation (`internal/smart/engine/rows.go` and `internal/bases/smartrows.go`): the live, visible bases in scope are listed most recently changed first, at most 50 (a top-level `base is` rule picks them directly); each gets one statement over its live `base_rows` with bound JSON paths and values, the rule tree folded per base so a base that cannot match is not queried; results merge by the display's sort (`due` sorts by the first `cell_date` rule's field, `name` by the primary value, `created`, otherwise `modified`), missing keys last. All statements run under the 2 s statement timeout (`partial: true` when it ends them). There is no cursor: `evaluate` answers one page of at most `limit` records with `plan: "rows"`, and `counts` runs the same statements capped at 1000. Record counts are not kept by deltas and evaluations carry no `ETag` (record writes do not move the workspace revision), so a records smart folder is evaluated on every request. Results are not evaluated on the device.

```json
{ "rows": [ { "kind": "row", "record": { "id": "<row id>", "base": "<base id>", "baseName": "Launch", "title": "Book venue", "date": "2026-10-16", "updated": "..." } } ],
  "nextCursor": "", "total": 1, "totalCapped": false, "plan": "rows", "partial": false }
```

## `POST /api/smart/evaluate`

Body: `{"workspace": "...", "id": "<smart item id>" | "doc": {...draft}, "cursor": "", "limit": 50}` (limit 1 to 200, default 50). A draft is for the builder preview and for built-in smart folders, which are defined in code.

```json
{ "rows": [ { "kind": "item", "item": { "...": "a compact listing row, never doc" }, "why": "tagged tax" } ],
  "nextCursor": "...", "total": 6, "totalCapped": false, "plan": "indexed", "partial": false }
```

- `total` is capped: it counts at most 1000 (`totalCapped: true` then; show "999+"). It is sent with the first page only.
- `plan` is `indexed` (an index drives the query), `ordered-scan` (no rule is indexed, but the sort key has an index) or `scan`. A `scan` runs under a 2 s statement timeout and returns `partial: true` with what it found.
- `why` is a short reason derived from the document's top-level rules (tag, person, starred, opened).
- The cursor holds each query arm's position, so paging is stable while rows are inserted; sorting is by the display's sort key, missing keys last, ties by id.
- `ETag`: `"<process>-<workspace revision>-<structure epoch>-<hash of the question, user and local day>"`. Send it back as `If-None-Match`; an unchanged workspace answers `304` without a query. The revision is bumped by the items and per-user item state hooks and resets on restart; the process id makes a restart look like a change.
- Errors: `400` for an invalid document or cursor, `404` for an id that is not a live smart folder of the workspace.

## `POST /api/smart/counts`

Body: `{"workspace": "...", "items": [{"id": "..."} | {"key": "builtin:due-this-week", "doc": {...}}]}`, at most 30 entries. Response: `{"counts": {"<id or key>": {"total": 6, "capped": false} | null}}`. A count that did not finish within the 300 ms budget is `null` and the client asks again; a missing smart folder is left out. Carries an `ETag` like evaluate.

## `POST /api/smart/drop-preview`

Body: `{"workspace": "...", "id" | "doc", "itemIds": ["..."]}` (item ids). Says what dropping them onto the smart folder would do. Only rules of a top-level `all` group count:

| Rule | Drop does |
| --- | --- |
| `tag has_any` | adds the first tag |
| `starred is true` | stars |

```json
{ "actions": [ { "field": "tag", "tag": "tax", "phrase": "tagged tax" } ],
  "skipped": [ { "field": "kind", "reason": "can't be set by a drop" } ],
  "sentence": "It's tagged tax. Rules that can't be set (like Kind) are skipped. Its location doesn't change.",
  "refused": false }
```

`refused` is true when nothing can be set. The server applies nothing: the client sends each action through the existing patch endpoints, and a drop never moves an item.

## `POST /api/smart/home`

Body: `{"workspace": "..."}`. Returns `{"id": "<folder id>"}`: the "Smart folders" system folder at the workspace root, where new smart folders go when the caller names no other place. It is created on the first call (a client cannot create it: `system` is server-only) and cannot be renamed, moved or deleted.

## Indexes

`item_tags` (server-only: `workspace`, `item`, `tag`; unique on all three, index on `(workspace, tag, item)`) is derived from `items.tags` on every create and update that touches tags, on copy, and removed with the item. The partial indexes `idx_items_updated (workspace, updated, id)`, `idx_items_size_files` serve the other rules; the query-plan tests in `backend/internal/smart/engine/plans_test.go` assert the use of each.
