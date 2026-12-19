# Mount Drift over WebDAV

Drift speaks WebDAV, so Finder, Windows Explorer, rclone and many mobile apps can open your workspace like a drive. Folders are folders, uploaded files are files, and pages, task lists and whiteboards appear as real files (`Budget.dpage`, `Chores.dtasks`, `Plan.dboard`) that you can copy, back up and put back.

## What you need

1. **The address of a workspace:** `https://<your server>/dav/<workspace id>/`. Settings › Phones and apps shows it for the workspace that is open (the gear at the foot of the rail opens Settings).
2. **An app password.** Open Security, give the password a name (for example "MacBook Finder"), press Create password, and copy it. It is shown once. Each device should get its own, so you can revoke one without touching the others.
3. **Your user name:** the email address of your Drift account.

Use HTTPS. Basic sign-in sends the app password with every request, and Windows refuses plain HTTP unless you change a setting (see below). Revoking an app password takes effect on the next request.

## macOS Finder

1. Finder, Go, Connect to Server (Cmd+K).
2. Enter the address and press Connect. Choose "Registered User", enter your email address and the app password.
3. The workspace appears under Locations.

Finder scatters `._name` and `.DS_Store` files around. Drift stores them (Finder needs to read them back) but marks them hidden: they never show in the app, in search or in counts, and deleting one removes it for good.

If a copy to the mounted drive stalls, check that your reverse proxy does not limit request body sizes below your largest file.

## Windows Explorer

*These steps follow Microsoft's documentation. The server side is covered by the litmus and rclone suites.*

1. This PC, Map network drive (or right-click, Add a network location).
2. Folder: the address. Tick "Connect using different credentials" and enter your email address and the app password.

Three Windows limits matter:

- **Files over 50 MB fail to copy** with "The file size exceeds the limit allowed". Raise the limit in the registry: key `HKEY_LOCAL_MACHINE\SYSTEM\CurrentControlSet\Services\WebClient\Parameters`, DWORD `FileSizeLimitInBytes`, value `4294967295` (the maximum). Then restart the WebClient service (`net stop webclient`, `net start webclient`) or reboot.
- **Plain HTTP sign-in is refused** by default. Prefer HTTPS. On a trusted network only, set DWORD `BasicAuthLevel` in the same key to `2`, and restart the service.
- **The drive's size and free space are those of your PC's own system drive (C:)**, not Drift's. Windows' built-in WebDAV client does this for every server and never asks the server for its figures, so nothing in Drift can change it. Drift does report what a workspace uses and has left; Finder, Linux file managers and `rclone about` show it. For the real figures on Windows, mount with rclone (below) or look at Settings, Storage in Drift.

Windows opens many connections at once; if Explorer is slow, try rclone below, which is much faster for big trees.

## rclone

Create a remote (one-time):

```sh
rclone config create drift webdav \
  url https://drift.example.com/dav/<workspace id>/ \
  vendor other \
  user you@example.com \
  pass "$(rclone obscure '<app password>')"
```

Then:

```sh
rclone ls drift:                       # list
rclone copy ~/Documents drift:Documents # upload a tree
rclone copy drift:Documents ~/restore   # download it again
rclone mount drift: ~/Drift --vfs-cache-mode writes
```

**Two-way sync** with `bisync`. The first run needs `--resync` to establish the baseline; after that, run it without:

```sh
rclone bisync ~/Drift-sync drift:sync --resync --compare size   # once
rclone bisync ~/Drift-sync drift:sync --compare size            # every time after
```

Drift does not report content hashes over WebDAV and modification times are the server's save times, so compare by size (`--compare size`). A second `bisync` right after the first reports "No changes found".

## iOS and Android

*These steps follow the apps' documentation. Report problems with the app name and what failed.*

- **iOS:** the Files app cannot connect to WebDAV by itself. Use an app that adds a WebDAV location to Files or has its own browser (for example Documents by Readdle), and enter the address, your email address and the app password.
- **Android:** WebDAV is built into many file managers (Solid Explorer, CX File Explorer, Total Commander with its WebDAV plug-in) and into FolderSync for scheduled sync. Choose WebDAV, enter the address, your email address and the app password.

## How writes behave

- **Plain files:** a `PUT` over an existing file adds a new version (Drift keeps the old one; see version history). Nothing is lost.
- **Pages, task lists and whiteboards are protected.** They are overwritten only when the client proves it saw the current version with an `If-Match` header carrying the file's ETag (rclone and well-behaved sync tools do this by reading the ETag first). Without a matching `If-Match`, Drift keeps your upload as a **conflict copy** next to the original: `Budget (conflict).dpage`. The response is `201 Created` with `Location` pointing at the copy and `X-Drift-Conflict: true`. Open both, and keep the one you want.
- **Pages with subpages** appear as a single `Budget.dpages` file, never as a folder. Listing, moving, renaming, copying and deleting them work. Downloading one gives a `.dpages` file (a zip holding the page and its subpages); saving it back with `If-Match` replaces the page and its subpages in place, and without a current `If-Match` (Finder never sends one) keeps your upload as `Budget (conflict).dpages` next to it. Subpages you removed from the package go to the trash.
- **Delete** moves the item to the trash, where it can be restored for 30 days.
- **Names** are unique per folder, ignoring upper and lower case. Native files keep their extension; renaming `Budget.dpage` to a name without `.dpage` is refused.
- **A `COPY`** of a folder is a full copy (files share their stored bytes, so no space is used until they change). Very large copies hold the server's write lock while they run.
- **Storage limits:** uploads over the workspace quota answer `507 Insufficient Storage`.

## Limits and safety

- `PROPFIND` with `Depth: infinity` is refused with `403` (`propfind-finite-depth`). A request without a `Depth` header is treated as depth 1.
- Each app password is rate limited (200 requests a second by default, `DRIFT_WEBDAV_RATE`); the limit is answered with `429` and `Retry-After`. Repeated failed sign-ins from one address are blocked for a minute.
- Request logging is off. Set `DRIFT_WEBDAV_LOG=1` for one line per request (method, path, status, time); server errors are always logged.
- **Locks are kept in memory** (`NewMemLS`, wrapped by `locks.go`, which also remembers where each lock is). They do not survive a server restart; clients notice and lock again. Shared locks are not supported. A file (or a folder above it) that a client has locked opens in the document editor read-only, with a notice.

## Compliance

The automated suite (`go test ./internal/webdav`, which CI runs too) runs [litmus](http://www.webdav.org/neon/litmus/) 0.13 and the real rclone against the server.

| litmus group | Result |
| --- | --- |
| basic | 16 of 16 |
| copymove | 13 of 13 |
| props | 30 of 30 |
| http | 4 of 4 |
| locks | 32 of 34 |

The two known `locks` results come from `golang.org/x/net/webdav`: `lock_shared` (shared locks are not implemented, the server answers 501) and `fail_complex_cond_put` (an `If` header that combines a bogus lock token with an ETag is not evaluated, so the `PUT` succeeds instead of answering 412).

## Manual check for contributors

Automated tests cannot mount a desktop. After a change to WebDAV, check by hand:

1. Mount the workspace in Finder.
2. Copy a folder with some files into it; reopen it in the web app and see the files.
3. Copy a `.dpage` out and open it; copy it back (a conflict copy appears, because Finder sends no `If-Match`).
4. In the web app, confirm that no `._*` or `.DS_Store` entries are listed or found by search.
