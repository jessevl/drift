# Devices API

Implemented in `backend/internal/devices`, on the `app_passwords` collection of `backend/internal/webdav/passwords.go`.

A **device** is an app password of kind `device` that may also open an API session. A phone that backs up in the background for months cannot rely on a token that expires and cannot sign in with a password (under Yard nobody has one), so a signed-in person links it once and it keeps a secret `<id>.<secret>`: it trades the secret for an ordinary PocketBase token whenever the token ran out. Everything else about the secret is the app password's: bcrypt hash only, 160 random bits, at most 50 per account (counting both kinds), listed, renamed and revoked through `/api/app-passwords`.

| Kind | WebDAV (`/dav`, Basic auth) | `POST /api/devices/session` |
| --- | --- | --- |
| `dav` (the default) | yes | never (`401`) |
| `device` | yes | yes |

## Linking: grant and claim

Both ways of linking end with the phone calling `POST /api/devices/claim` once.

### `POST /api/devices/grants`

A signed-in person (a Yard-signed-in session too). Body `{"name"?, "challenge"?}`: `name` at most 100 characters, a label the claim uses when the phone sends none; `challenge` the base64url SHA-256 of a verifier the phone keeps (43 characters of `A-Za-z0-9_-`, no padding), see "Challenge" below. Answer `200`:

```json
{ "id": "k3j2h1…", "code": "<43 URL-safe characters>", "expires": "2026-12-08T10:05:00Z", "server": "https://drift.example.net" }
```

- `code` is 256 random bits, valid five minutes, single use. Only its SHA-256 is stored (`device_grants.codeHash`); the code is never readable again.
- `id` names the grant in the device list (`grantId` of the device that claimed it), so the web app can wait for its own grant.
- `server` is the address the phone should call: `DRIFT_PUBLIC_URL`, else the `Origin` of the request, else its scheme and host.
- A person keeps at most 5 open grants; making one deletes expired ones and the oldest beyond that.
- Errors: `400` malformed `challenge` or a name over 100 characters, `401` signed out, `429` more than 10 grants a minute.

### `POST /api/devices/claim`

Public, no sign-in. Body `{"code", "verifier"?, "name", "platform"?, "model"?}`: `name`, `platform` and `model` at most 100 characters each (`name` may be empty when the grant has one). Answer `200`, once per code:

```json
{ "device": "<id>.<secret>", "token": "<auth token>", "record": { "…": "the users record, as password sign-in returns it" }, "server": { "name": "drift.home", "version": "0.4.19" } }
```

`token` and `record` have the shape of the answer password sign-in gives (the same function builds the record), so a client can start using the account at once; the token is a device session's (one hour, not renewable, see `POST /api/devices/session`). `device` is shown here and nowhere else: the phone must store it.

- **One answer for every failure of the code:** an unknown, malformed, expired or already used code, a missing or wrong `verifier`, and a code made by a disabled account all answer `400` "This link code is not valid or has expired. Start again on the other device."
- **Single use under a race:** the grant is deleted and the device created in one transaction; the delete only succeeds for a row that still exists and has not expired, so of two claims sent together exactly one wins and the other gets that `400`.
- A full list (50 devices and passwords) answers `400` "At most 50 app passwords and devices; remove one you no longer use"; the grant is left as it was and can be claimed once there is room.
- Other errors: `400` a name, platform or model over 100 characters or no name at all, `429` more than 10 claims a minute from one address.

### Challenge (PKCE S256)

A custom scheme such as `drift://` can be registered by any app on the phone, so whoever receives `drift://link?...&code=...` might not be Drift. A grant made for the browser way therefore carries `challenge = base64url(SHA-256(verifier))` (the verifier is 43 to 128 characters of `A-Za-z0-9-._~` that the phone makes and keeps; it never leaves the phone before the claim). `verifier` is then required in the claim and must hash to the challenge (constant-time comparison). A wrong verifier does not use the grant up (it cannot be guessed, and the real phone may still claim); the failure counts against the claim rate limit. A grant without a challenge (the QR way, where the phone scans the code from a screen the person is looking at) ignores any verifier.

## `POST /api/devices/session`

Public. Body `{"device": "<id>.<secret>"}`. Answer `200 {"token", "record"}` in exactly the shape of `POST /api/collections/users/auth-with-password`, for the device's account, and the `lastUsed` of the device is set (at most once a minute). The token is a PocketBase static token: it works for **one hour** and cannot be renewed (`auth-refresh` hands the same token back), so the phone asks for a new session with its secret when the token ran out. No MFA step and no sign-in alert are involved, because the person who linked the device was signed in.

- **`401` "This device is not linked any more. Link it again from Drift's settings."** with the header **`X-Drift-Device: removed`** for every refusal, with the same message and the same cost (a bcrypt comparison is always spent): an unknown id, a wrong secret, a malformed value, a revoked device, a `dav` password, a disabled account and a removed account.
- `400` when the body is not JSON or has no `device`. `429` after 20 calls a minute from one address or 10 calls in five minutes naming one device id.
- **Managed mode (Yard):** the route works as it does standalone and never answers `403 Sign in with Yard.`; the device was linked by someone who was signed in. A person Yard disables (`users.disabled`) has no sessions and their devices stop at once (`401`); enabling them again revives the same devices. The check is the one WebDAV app passwords have always had (`disabled = 0` in the lookup).
- A revoked device cannot open new sessions, and the token it already holds stops within the hour. A renewable token would not do: a removed phone could refresh it for ever.
- **A device session cannot manage credentials.** `POST /api/devices/grants` and `POST`, `PATCH` and `DELETE /api/app-passwords` answer `403` "A linked device cannot manage devices and app passwords. Open Drift in a browser for that." to a device session's token (told apart by the token's missing `refreshable` claim); `GET /api/app-passwords` works. A phone that was stolen or removed therefore cannot use the token it still holds to link another device or to make an app password that would outlive it.

## Linking, way 1: a QR code from the web app

Settings › Phones and apps, **Add a phone**. The web app makes a grant without a challenge, shows a QR code and the same text, a countdown and polls `GET /api/app-passwords` until a device with its grant's `id` as `grantId` appears; then it says "Linked: <name>" so a wrong phone is noticed and can be revoked in the list below at once.

The code is `drift://link?server=<server>&code=<code>` with `server` percent-encoded (`encodeURIComponent`). The QR is drawn in the browser (`frontend/src/lib/qr`, byte mode, level M, up to version 10) from the same text.

## Linking, way 2: sign in on the phone's browser

The app makes a verifier and its challenge and opens, in the system browser, `<server>/link-device?challenge=<c>&name=<n>&return=drift://link` (`name` optional, up to 100 characters). The page:

- needs a session. Nobody signed in: the normal sign-in comes first (the password form, or under Yard the redirect to Yard and back through `/suite/callback`) and the page opens afterwards with its whole query.
- refuses (a plain message, no redirect, no buttons) when `return` is anything but exactly `drift://link` (so it is not an open redirect), when `challenge` is not 43 base64url characters, or when it is shown inside a frame. The server's headers already forbid framing every page (`X-Frame-Options: SAMEORIGIN`, `frame-ancestors 'self'`).
- shows the device name, the account it will be linked to, a sentence that the phone gets full access to that account's Drift, and **Link** / **Cancel**. Nothing is made before the click.
- Link makes a grant with the challenge and sends the browser to `drift://link?server=<server>&code=<code>`; Cancel sends it to `drift://link?error=cancelled`.

The phone then calls `POST /api/devices/claim` with the code and its verifier.

## For app authors

1. **Link.** Either scan the QR (parse `server` and `code`, claim without a verifier), or start the browser way: make 32 random bytes, `verifier` = their base64url, `challenge` = base64url of the SHA-256 of the verifier's ASCII bytes, open the page, and wait for `drift://link?server=…&code=…` (or `error=cancelled`). Then `POST {server}/api/devices/claim` with `{code, verifier, name, platform, model}`.
2. **Store** `device` (in the Android keystore-backed storage) and the `token`. The `device` string is the one long-lived credential; the token is a cache of it.
3. **Call the API** with `Authorization: <token>` (PocketBase's token, no `Bearer`). A device session can do what its account can except manage credentials: list the workspaces it belongs to (`GET /api/collections/workspaces/records`), make folders (`POST /api/folders/ensure`, [uploads.md](uploads.md)) and upload. Uploads go to the resumable endpoint ([uploads.md](uploads.md)); ask `POST /api/workspaces/{id}/known` before uploading ([blobs.md](blobs.md)), and again after the last byte to check that the server holds the hash you sent; send the file's taken or modified time as `modified`. The Android app files phone media under `Photos/Phone backup/<device name>/<year>` (inside the Photos folder, so the files show in Photos).
4. **Refresh.** The token lasts one hour; do not call `auth-refresh`, it does not renew this token. When a request answers `401` (or shortly before the hour is over), call `POST /api/devices/session` with the stored `device` and use the new token. Do this at most once per failed request, and wait before retrying a `429` (ten sessions in five minutes per device).
5. **On `401` with `X-Drift-Device: removed` from the session call**, the device is gone (revoked, the account disabled or removed): stop uploading, drop the stored secret and ask the person to link again. Do not retry in a loop. A `401` **without** that header is not Drift's answer: a sign-in page stands in front of Drift (Yard's gate answers `401` to a call that has no Yard session, as it does on a public name). Keep the secret, stop the run and say that the server asks for a sign-in; the phone works again where Drift is reached directly, such as on the home network.
6. A token from `session` opens everything the account can open for an hour, except making, renaming and removing devices and app passwords: keep it as private as the secret.

## Audit

App passwords have no audit or activity log (`internal/activity` is per workspace and per item), so grants, claims, revoked sessions and revocations are not logged anywhere beyond PocketBase's request log, which holds no bodies and so no codes or secrets. The list shows when each device last signed in.

## Limits at a glance

| What | Limit |
| --- | --- |
| Grant code | 256 bits, 5 minutes, single use, 5 open per person |
| Grants | 10 a minute per person |
| Claims | 10 a minute per address |
| Sessions | 20 a minute per address, 10 per five minutes per device id |
| Devices and app passwords | 50 per account together |
| Name, platform, model | 100 characters each |

The limiters are the persistent kind of `docs/architecture.md` ("Limits and keys"), buckets `device-grant-user`, `device-claim-ip`, `device-session-ip` and `device-session-id`.
