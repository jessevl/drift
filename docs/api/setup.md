# Setup claim (Yard)

The first-run handshake of Yard's suite contract (`docs/api/suite.md` in the Yard repository). Yard deploys `deploy/yard.yml`, calls `POST /api/setup/claim` once, and hands the answer's link to the person. Without `DRIFT_SETUP_TOKEN` none of this exists: the claim answers `404`, and registration is as `DRIFT_REGISTRATION_CLOSED` says.

## Variables

| Variable | Meaning |
| --- | --- |
| `DRIFT_SETUP_TOKEN` | 64 hex characters, set by Yard. Never logged, never returned. |
| `DRIFT_PUBLIC_URL` | The address people use; the claim's `publicUrl` carries the same value. |
| `DRIFT_TRUSTED_PROXY_HEADERS` | Comma-separated headers (Yard sets `X-Forwarded-For`), saved into PocketBase's trusted proxy setting at start so the rate limits see the client address. Empty keeps the setting as it is. |

While a token is set and the claim is not spent (its admin has not set a password through the link), **self-service registration is closed** (`POST /api/collections/users/records` answers `403`, `registrationOpen` in `GET /api/config` is `false`). Once the claim is spent the setting follows `DRIFT_REGISTRATION_CLOSED`, which is closed unless set to `false`.

## Standalone owner link

Without `DRIFT_SETUP_TOKEN`, `DRIFT_ADMIN_EMAIL` and `DRIFT_ADMIN_PASSWORD`, a server with no owner prints `<DRIFT_PUBLIC_URL or http://localhost:PORT>/claim/<secret>` to stdout at every start (24 hours, once; an earlier link dies). `GET /api/claim/{token}` answers `createOwner: true`; `POST /api/claim/{token}/accept` takes `{email, name, password}`, creates the owner and signs in. Sign-up requests are refused with 403 while there is no owner.

## `POST /api/setup/claim`

Header `X-Setup-Token`. Body (at most 4 KiB): `{"household":{"name","timeZone"},"admin":{"name","email"},"publicUrl"}`. The first user gets their own "Personal" workspace and owns a real shared workspace named after `household.name` (`workspaces.isHousehold`), and `household.timeZone` is the user's time zone. The user is verified and has a password nobody knows.

Answer `200 {"url","expiresAt"}`: `url` is `publicUrl` + `/claim/<secret>`, `expiresAt` is RFC 3339 in UTC, one hour ahead.

| Status | When |
| --- | --- |
| `400` | Not JSON, or a field breaks its rules (`data` names it). Nothing is created and the claim is not spent. |
| `401` | `X-Setup-Token` is missing or wrong (constant-time comparison). |
| `404` | No `DRIFT_SETUP_TOKEN`. |
| `409` | Spent: the admin has set a password through the link, or a user signed up before any claim. Holds for every later call, with the right token too. Also a repeated call whose household or admin differs from the first. |
| `429` | After five wrong tokens, for a minute (the right token too). |
| `503` | Not ready (still migrating). |

The claim's user is the owner: the first user, who (standalone) is also the PocketBase superuser with the same e-mail and password; under Yard there is no superuser until Yard switches the database admin on (see [accounts.md](accounts.md)).

A claim stays open until the admin has set a password through the link. While it is open, another call with the right token and the same household and admin answers `200 {"url","expiresAt"}` with a fresh link, and every earlier unused link stops working (its row is deleted). Spent is "a `setup_claims` row has `usedAt` set, or a user exists and no claim was ever made", decided in the transaction.

## The link

The secret is 32 random bytes, stored only as its SHA-256 in `setup_claims`, valid for one hour and one use. The request log masks it (`/claim/[token]`), and the page is served with `Referrer-Policy: no-referrer` and `noindex`.

- `GET /api/claim/{token}` answers `{person:{name,email}, household:{name,timeZone}, managed}` (`managed` is true under Yard, where the page asks for no password), or `404` for a link that is unknown, used or expired.
- `POST /api/claim/{token}/accept` with `{password}` (8 characters to 71 bytes) sets the password, marks the link used and answers like a password sign-in (`{token, record}`). It shares the auth rate limit. A second use is `404`. **Under Yard** (`DRIFT_YARD_URL` and `DRIFT_SUITE_SECRET` set) a Yard link sets no password: the body may be empty, a `password` in it is ignored (not refused), the owner keeps the random unusable password from the claim, and the answer is the same session. The standalone owner link still needs one.

The page `/claim/<token>` is public: it shows the person's name and address, takes a password and signs them in. Under Yard it shows the welcome and one "Open Drift" button, no password field.

## Recovery

There is no e-mail reset. `DRIFT_RESET_ADMIN_PASSWORD` (8 characters to 71 bytes, not trimmed) at start sets the password of the user named by `DRIFT_RESET_ADMIN_EMAIL`, or of the owner when that is unset; the owner's superuser follows and every session of that account ends. Under Yard it sets the password of the database admin superuser (`dbadmin@drift.yard.local`, created if needed) and no one else's. An open claim of that user counts as spent (`usedAt` is set), so its link no longer works. It works with or without `DRIFT_SETUP_TOKEN`. A password under 8 characters or over 71 bytes, an unknown e-mail or a server with no owner change nothing and log why; success logs a warning to remove the variable, never its value. Yard sets both variables for "Reset the admin password".
