# Sharing and file requests

Public links give people without an account read access to one item (a file, a folder with everything below it, or a native item). File requests let them upload into one folder. Public form links let them add rows to a base through one of its form views. All are made by workspace members and all are keyed by a token.

## Tokens and secrets

- A token is 32 random bytes, base64url without padding (43 characters). It is returned once, in the response that creates the link or request (`url` is `/s/<token>`, `/r/<token>` or, for a form link, `/f/<token>`), and never again.
- The database keeps only `tokenHash`, the hex SHA-256 of the token (unique index). Passwords are bcrypt hashes (at most 72 bytes).
- The `shares` and `file_requests` collections have no API rules: clients never read them through the record API, and no endpoint returns a token or a hash.

## Member endpoints (sign in required, role `member` or higher)

| Method and path | Body | Answer |
| --- | --- | --- |
| `POST /api/items/{id}/shares` | `{allowDownload?, expires?, password?, downloadLimit?, formView?}` | `{share, token, url}` |
| `GET /api/items/{id}/shares` | | `{items: Share[]}` |
| `GET /api/workspaces/{id}/sharing` | | `{shares, requests}` made by the caller, newest first |
| `PATCH /api/shares/{id}` | `{expires?, password?, clearPassword?, allowDownload?, downloadLimit?, revoked?}` | `{share}` |
| `DELETE /api/shares/{id}` | | 204 (removes the row; revoking keeps it for the Shared view) |
| `POST /api/folders/{id}/requests` | `{title?, message?, expires?, maxFileSize?, requireName?}` | `{request, token, url}` |
| `GET /api/folders/{id}/requests` | | `{items: Request[]}` |
| `PATCH /api/requests/{id}` | the same fields and `revoked?` | `{request}` |
| `DELETE /api/requests/{id}` | | 204 |

`expires` is RFC 3339 and must be in the future (`""` clears it on PATCH). A link or request can be changed by its maker or a workspace admin. A request needs a plain folder (not a page folder). Creating a link logs `shared` in the activity log.

With `formView` the link is a public form link to that form view of a base (400 if the item is not a base, the view is not a form, or a password is given); it never allows downloads, and a PATCH that sets a password or downloads on it is a 400.

`Share` is `{id, item, itemName, itemType, created, createdBy, expires, hasPassword, allowDownload, downloadLimit, downloadCount, openCount, status, formView?}`; `status` is `active`, `expired`, `revoked` or `exhausted` (download limit used up). `Request` is `{id, folder, folderName, title, message, created, createdBy, expires, maxFileSize, requireName, receivedCount, status}`.

## Public endpoints (no sign-in)

Base `/api/public/s/{token}`. Every call is rate-limited by address, then resolved: unknown or malformed token, or a form link, 404; revoked, expired, or the shared item in the trash 410; a link with a password and no valid cookie 401 with `X-Drift-Password: required` (only `GET {base}` and `POST {base}/unlock` work then). Item ids are checked against the shared item: the id must be the item itself (`root` also names it) or have its `path` below the shared item's, in the same workspace, live and not hidden; anything else is 404, whatever the id looks like.

| Method and path | Answer |
| --- | --- |
| `GET {base}` | `{passwordRequired, item?, allowDownload, downloadsLeft (-1 = no limit), expires}`. Counts one open and logs `link_opened` (combined). |
| `POST {base}/unlock` `{password}` | the same metadata; sets the cookie `drift_s_<id>` (HttpOnly, SameSite Lax, one hour, signed over the link and its current password hash). 8 wrong guesses per link and address in 5 minutes, 60 per link per hour. |
| `GET {base}/items/{id}` | `{item, ancestors}` (the path from the shared item down) |
| `GET {base}/items/{id}/children?limit&cursor` | `{items, next}`: folders first, then by name, the app's keyset paging; no `path`, `doc` or user ids |
| `GET {base}/items/{id}/source` | `{mime, size, name, version, thumbs}` of a file |
| `GET {base}/items/{id}/content?v=s\|m\|l` | the file's bytes inline (Range), or a made thumbnail variant (404 if not made). Not a download: previews read it. |
| `GET {base}/items/{id}/download` | a file's bytes, a native item's package, a page folder's `.dpages`. Needs `allowDownload`; counts one download unless it is a resumed Range (anything but `bytes=0-`); logs `downloaded_via_link`. 410 past `downloadLimit`. |
| `GET {base}/zip?ids=a,b` | a streamed zip of the listed items (default: the shared item). Same rules as a download. |
| `GET {base}/items/{id}/page` | `{id, name, blocks}`: a page (or a page folder's first page) as flat display blocks. Text runs, never HTML; images through `…/assets/{sha}`; embedded items inside the share named, outside it an anonymous card. |
| `GET {base}/items/{id}/assets/{sha}` | an image or file the page itself owns |

A view-only link (`allowDownload` false) still previews: the bytes of a previewed file are readable inline, so "view only" hides the download actions but is not DRM.

## File requests

- `GET /api/public/r/{token}` returns `{title, message, requireName, maxFileSize, expires}` (404 or 410 when the request is not active; it never names the folder).
- `POST /api/public/r/{token}/upload`: multipart; an optional `name` field before the first `files` part (the sender's name), then up to 50 files and 32 MB. Results as in `POST /api/uploads/batch`.
- tus at `/api/public/r-tus/`: the upload metadata must carry `name` (file name), `requestToken` and, when the request asks for names, `uploader`. The request is checked when the upload is created and again when the last chunk arrives.
- Files are stored as plain files (an uploaded `.dpage` package is not parsed), never overwrite (`(2)` suffix), and land in the request's folder or, with `requireName`, in a subfolder named after the sender (separators and control characters replaced, at most 60 characters). The size cap and the workspace quota are enforced per file; 120 uploads per address and 600 per request per minute (429 after).
- Each stored file counts on the request (`receivedCount`) and logs `file_request_received` (combined per folder) with the sender's name in `data.by`.

## Public forms

Base `/api/public/f/{token}`. Every call is rate-limited by address (the public limit) and resolved like a link: unknown or malformed token, or a link that is not a form link, 404; revoked, expired, the base in the trash, or the view no longer a form 410. A form link reaches nothing else: the item endpoints above answer it 404, and no form endpoint returns a row.

| Method and path | Answer |
| --- | --- |
| `GET {base}` | `{title, description, submitText, thanks, submitAnother, maxFileSize, questions}`. A question is `{id, name, type, required, help?, hidden?, default?, showIf?, options?, time?}`. Only the types a visitor can answer without seeing the workspace are listed: text, long text, number, checkbox, select, multi-select, status, date, rating, progress, URL, email, phone and attachment (member, relation, page and item questions are left out, as are read-only fields). |
| `POST {base}/submit` `{cells}` | `{ok: true}` and nothing else; creates one row with no actor. The server re-checks what the page checked: an answer to a question the link does not ask is 400, a shown required question left empty is 400, a question hidden by its condition takes no answer; answers must be known option ids, texts at most 10,000 characters, finite numbers, ISO dates, at most 10 files per question. 10 submissions per address and 120 per link per minute (429 after); the body is at most 512 KB. |
| `POST {base}/upload` | multipart, one `file` part: stores the bytes (type sniffed, never taken from the sender) and answers `{blob, name, size, mime, receipt}`. 400 if the form asks no attachment question; 413 over the form's cap per file (`config.maxFileSize`, default 10 MB, at most 100 MB) or the workspace quota. Counts against the file request limits (120 per address, 600 per link per minute). |

An attachment answer is the list of uploaded files with their receipts. A receipt is an HMAC over the link, the hash and the size, so a submission can attach only files sent through the same link, at the size they had; receipts are dropped before the cell is stored.

## Activity

New actions: `shared`, `link_opened`, `downloaded_via_link`, `file_request_received`. Anonymous entries have no actor; `actorName` falls back to `data.by` so the activity text can say who sent a file.
