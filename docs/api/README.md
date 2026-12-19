# API reference

Endpoint contracts, one file per area. All `/api` endpoints need a signed-in user (`Authorization: <token>`) unless a file says otherwise; errors use PocketBase's shape. Items, tasks and a few other collections are also read and written through PocketBase's record API, which the sync engine uses.

| File | Covers |
| --- | --- |
| [items.md](items.md) | The item shape, the record API rules, folder listings and counts, the media timeline and summary, duplicates, move, copy, delete, restore, promote, demote and nest, trash purge |
| [home.md](home.md) | Item state (star, opened, offline), Recent, Starred, "Jump back in", backlinks, the trash listing, activity feeds (items, workspace, tasks), "Available offline" |
| [patch-realtime.md](patch-realtime.md) | Page block patches, whiteboard element patches, and the realtime topics and payloads |
| [search-export.md](search-export.md) | Search, item download formats (package, Markdown, JSON), the page folder package, workspace export |
| [blobs.md](blobs.md) | Content-addressed blobs: upload, download tokens, access rules, extraction, garbage collection |
| [uploads.md](uploads.md) | Resumable (tus) and batch uploads, conflict modes, quotas |
| [downloads.md](downloads.md) | Item and zip downloads, large-copy jobs and `GET /api/jobs/{id}` |
| [versions.md](versions.md) | File versions and retention, page and board history, Save to drive, storage report |
| [archive-edit.md](archive-edit.md) | Compress and extract |
| [image-edit.md](image-edit.md) | Photo editor: open with the recipe, original pixels, save a rendered edit with its EXIF, revert |
| [previews.md](previews.md) | Archive listings, comic pages, Office outlines, audio tags, thumbnails uploaded by the client |
| [sharing.md](sharing.md) | Public links and file requests, the public endpoints, activity |
| [webdav.md](webdav.md) | WebDAV behavior and app passwords |
| [devices.md](devices.md) | Linked devices (a phone's app password that may open a session): grants, claim, session, the QR and browser ways of linking, notes for app authors |
| [smart.md](smart.md) | The smart-folder rule document and its endpoints |
| [bases.md](bases.md) | Bases: storage, query, aggregate, batch writes, import and export, record comments, tasks from records, records linked to a page |
| [notifications.md](notifications.md) | The inbox: notifications for mentions and replies, the unread count, marking read, the realtime topic |
| [albums.md](albums.md) | Albums |
| [memories.md](memories.md) | Memories, places and GPS |
| [whiteboards.md](whiteboards.md) | Whiteboard documents and thumbnails |
| [presence.md](presence.md) | Presence on open items and the last-editor field |
| [office.md](office.md) | The document editor (built-in, in the browser): its lock, heartbeat, release and save, editing presence and blank documents |
| [unsplash.md](unsplash.md) | The cover-photo proxy and the cover shape |
| [suite.md](suite.md) | The suite apps list for the rail's app switcher |
| [suite-accounts.md](suite-accounts.md) | Drift managed by Yard: `/api/suite/info`, `/me`, the push routes, `/api/suite/signin`, the household workspace |
| [suite-restore.md](suite-restore.md) | Yard restores chosen files from a backup straight back into Drift: `plan`, `PUT blob`, `apply`, and the `restore` field of `/api/suite/info` |
| [setup.md](setup.md) | Yard's setup claim: `DRIFT_SETUP_TOKEN`, `POST /api/setup/claim`, the one-hour link, registration closed until it is spent |
| [linked.md](linked.md) | Linked folders: `DRIFT_LINKED`, live listings, reads and thumbnails, name search, Copy into Drive, who sees a folder, the read-only refusals |
| [photos-folders.md](photos-folders.md) | The folders Photos shows: `GET` and `PUT /api/photos/folders` (owner-only change), the default Photos folder, the `photos/<workspace>` realtime topic |
| [people.md](people.md) | People and faces: the owner-only switch and member notice, people, suggested groups, merge, the review queue, faces of a photo, the faces not yet named, "Tag someone", face crops, the `faces`, `faces-cluster`, `faces-learn` and `faces-purge` jobs |
| [compass.md](compass.md) | The AI features through Compass: which may show, search by meaning and by picture, rewrite (streamed), Settings › Compass and the `compass` background job |
| [packs.md](packs.md) | Data packs (manifest, pinned SHA-256, `DRIFT_PACKS_DIR` and `DRIFT_PACKS_URL`, the owner-only endpoints), the place pack, the street-name service and the Photos server settings |
| [accounts.md](accounts.md) | Deleting a workspace, handing it to an admin, deleting an account, and the account e-mails |

Also: `GET /api/config` (version, `serverName`, whether registration is open, `contact` from `DRIFT_CONTACT`, optional features, the office block), `POST /api/users/lookup`, `GET /api/health`. The workspace-scoped handlers all start with `workspaces.RequireMember`. Per-package behavior is also documented in the Go file headers.
