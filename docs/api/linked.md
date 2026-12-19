# Linked folders

Folders on the server's disk that Drift shows read-only at the top of Drive. Nothing is copied into Drift's storage: a directory is listed live, files are read in place, and "Copy into Drive" turns any part of one into ordinary Drift files. Code: `backend/internal/linked`.

## Configuration

`DRIFT_LINKED=<name>:/linked/<name>,<name>:<path>,…` names the folders. Each path is an absolute directory inside the container, mounted read-only by whoever deploys Drift (Yard adds the mounts and this variable). Names must not contain `/`, and each is unique ignoring case. A malformed value links nothing and logs why at start. Thumbnails are cached in `pb_data/linked-cache` (state, rebuildable).

## Paths and symlinks

Every path a client sends is relative to the linked folder, slash-separated. The server cleans it, refuses anything that is not local (`..`, NUL), resolves every symlink, and checks that the real location is inside the folder's real root (the same rule as Lighthouse's `resolve`, plus symlinks). A path that leaves the folder, and a symlink that points outside, answer `404` like a missing one. Listings leave such links out. Walks (the name index and Copy into Drive) never enter a symlinked directory; a symlink to a file inside the folder is read as that file.

## Who sees a folder

Workspace owners always see every linked folder; other members see a folder only when an owner chose them (table `linked_access`). The default is owners only. A member who may not see a folder gets `404` for it, as if it did not exist, and a file token stops working the moment the access is withdrawn.

## Endpoints

All need a signed-in member of the workspace. `{workspace}` is the workspace id, `{name}` the folder's name.

| Endpoint | Answer |
| --- | --- |
| `GET /api/linked?workspace=` | `{folders: [{name, readOnly: true, index}]}`: the folders the caller sees. `index` is `{indexing, indexedAt, count, truncated}`. |
| `GET /api/linked/{workspace}/{name}/entries?path=&sort=&dir=&offset=&limit=` | One page: `{entries: [{name, path, type: "folder"\|"file", size, modified, mime}], total, offset}`. `sort` is `name` (default), `size`, `updated` or `kind`; `dir` is `asc` or `desc`; folders come first. `limit` is at most 500. |
| `GET …/search?q=&limit=` | `{entries, index}`: names that contain every word of `q`, from the background index. |
| `POST …/open` | Starts a refresh of the name index when it is older than five minutes (it is also rebuilt every hour). Answers `{index}`. |
| `POST …/token` | `{token}`: an hour-long token for this folder, for `<img>` and `<video>` URLs. |
| `GET …/file?path=&t=&download=1` | The bytes with Range support, inline where the browser can show them. `t` is the folder token, or send the sign-in. |
| `GET …/thumb?path=&v=s\|m\|l&t=` | A WebP thumbnail made on first request into `pb_data/linked-cache`; `404` for types without one. |
| `POST …/copy` `{path, parent}` | Copy into Drive. `202 {job}`. `parent` is the Drive folder id (`""` for the root). See below. |
| `GET/PUT …/access` | Owners only. `{users: [ids]}`: the non-owner members who see the folder. `PUT` replaces the list; ids that are not members are `400`. |

**Read-only.** Every other `POST`, `PUT`, `PATCH` and `DELETE` under `/api/linked/{workspace}/{name}/…` answers `403` with "Read-only. Lives on the server's disk." Upload, rename, move, delete, share links and versions do not exist for linked folders.

## Copy into Drive

A folder is copied into a new folder of the same name under `parent` (a taken name gets " (2)"); a file is copied into `parent`. The work is the job `linked_copy`, followed with `GET /api/jobs/{id}` (`done`, `total`; the result is `{copied, skipped, failed: [{path, reason}]}`). The job is resumable: a restart runs it again from the start, and a file whose name already exists in the destination with the same bytes is skipped, so nothing is copied twice. Files are stored through the upload service, so identical bytes are stored once (the blob store is content-addressed). Files that cannot be copied (an invalid name, a full quota) are listed in `failed`; the rest still copy. Native extensions (`.dpage` and the like) are copied as plain files. The caller needs the member role; the access check repeats when the job runs.

A known edge: if the destination already holds a different file under a file's name, the copy gets a " (2)" suffix, and a restart in exactly that window can leave a second suffixed copy.
