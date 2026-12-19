# Suite accounts (Drift managed by Yard)

Drift's side of Yard's accounts contract (`docs/api/suite-accounts.md` in the Yard repository). A standalone Drift does not use it.

## Configuration

`DRIFT_YARD_URL` (Yard's address for the browser, no trailing slash) and `DRIFT_SUITE_SECRET` (64 hex characters). Both set: managed. One set, or a secret that is not 64 hex characters: Drift logs one line (never the secret) and stays standalone. Two keys derive from the secret: push key = HMAC-SHA256(secret bytes, `yard-suite-push-v1`), hex; sign-in key = HMAC-SHA256(secret bytes, `yard-suite-signin-v1`), raw. Managed also closes registration (`registrationOpen: false`).

## Routes

| Route | Who | Answers |
| --- | --- | --- |
| `GET /api/suite/info` | public | `{managed:false}` or `{managed:true, yardUrl, clientId:"drift", public, restore}` (`restore` is the version of the restore routes, 1: [suite-restore.md](suite-restore.md); Yard offers "Back into Drift" only when it is 1 or more). `public` is true, and `yardUrl` is Yard's public sign-in address, when the request's Host is one of the public origins Yard pushed (`PUT /api/suite/config`); otherwise `false` and the home Yard address |
| `GET /api/suite/config` | push key | `{publicOrigins:[...], signinUrl, homeNets:[...]}` as stored (empty list and `""` when none) |
| `PUT /api/suite/config` | push key | `{publicOrigins:["https://drift.example.net"], signinUrl:"https://signin.example.net"}`: `https` origins without a path (at most 16), `signinUrl` an `https` origin or `""`; `[]` and `""` clear it. `204`; `400` otherwise; `401` without the key; `404` when standalone. Kept in `_params` (key `suite_gate`). Optional `homeNets` (Yard detects the box's on-link global IPv6 prefixes): at most 16 masked IPv6 prefixes in `2000::/3`, `/48` to `/64` (`400` otherwise; omitted means none; `GET` returns it). Managed only, an address inside one of them counts as home for the superuser and `/_/` rule, held in memory (updated on `PUT`, loaded at start). A public Host stays `404`. |
| `GET /api/suite/me` | signed in | `{managed, owner, admin, household}`: the person's Drift role (the fields are hidden from the record API) and the id of the household workspace (`""` when none) |
| `GET /api/suite/roles` | push key | `{roles:{admin, member}}`, each at most 80 characters |
| `GET /api/suite/people` | push key | `{people:[{sub,name,email,role,enabled}]}`; accounts not linked to Yard have `sub: null` |
| `PUT /api/suite/people/{sub}` | push key | Upsert (below); `200` with the person, `400` bad input, `409` e-mail used by another account (`data.email`) or a second owner |
| `DELETE /api/suite/people/{sub}?data=keep\|delete` | push key | `204`; `409` for the owner; `204` for an unknown sub; `400` for another `data` |
| `GET /api/suite/dbadmin` | push key | `{enabled, email}`: whether the database admin (the PocketBase superuser) exists |
| `PUT /api/suite/dbadmin` | push key | `{password}` (8 characters to 71 bytes): creates the superuser `dbadmin@drift.yard.local` or sets its password and ends its sessions; `200 {email}`, `400` for a bad password |
| `DELETE /api/suite/dbadmin` | push key | Removes the superuser; `204`, also when there is none |
| `POST /api/suite/signin` | public, rate limited like password sign-in | Body `{idToken, nonce}`; `200` with the session answer of password sign-in (`token`, `record`), `400` malformed, `401` any failed check, `403` disabled, `404` standalone |

The restore routes (`/api/suite/restore/plan`, `/blob`, `/apply`) are push routes too and are specified in [suite-restore.md](suite-restore.md).

The push routes need `Authorization: Suite <push key>`, compared in constant time: `401` without it, `404` when standalone. They unbind PocketBase's reject-unknown-token check on those routes only; `/api/suite/info` and `/api/suite/signin` are on the dead-token public list (a stale session token is dropped).

## People

`PUT` finds the account by `users.yardSub`. With none and `role: owner` it links the existing owner (whatever its e-mail); otherwise it creates an account with a random password nobody knows. It sets name, e-mail and role (`admin` is `users.admin`; the owner stays owner), `enabled:false` sets `users.disabled` and ends sessions (the token key changes; device passwords stop working), and the owner is never disabled. A new account gets its "Personal" workspace through the usual hook. In the household workspace the person is a member or admin matching their role; a role change moves the membership role; disabling keeps memberships. `DELETE` follows account deletion without the password: workspaces the person owns with other people go to the owner, ones they are alone in are deleted; their personal workspace is deleted with `data=delete` and handed to the owner as "<name> (kept)" with `data=keep`; items they made elsewhere stay.

Admin in Drift is `users.admin`: it may change the server-wide settings that were owner-only (data packs, the Photos street-name service and map) but is not the owner, who alone owns the instance (the PocketBase superuser) and cannot be changed or removed.

## Sign-in

Verified by Frameer's `suitetoken`, in this order: three dot-separated parts of strict base64url (`400` otherwise), `alg` exactly `HS256`, the signature under the sign-in key, claims that decode as typed JSON (`400` otherwise), `iss` = `DRIFT_YARD_URL`, `aud` = `drift`, a `sub` of 1–64 letters, digits, `_` or `-`, a `jti` of 1–64 bytes, `iat` present, at most five minutes ahead and before `exp`, `exp` in the future and at most ten minutes ahead, `nonce` equal to the posted one, a `jti` not seen in the last ten minutes (memory only); every other failure is one `401`. A disabled account is `403` ("You don't have access to Drift. Ask your Yard admin.") before anything is changed. Then the person is upserted from the token and the session answer is returned. In managed mode **nobody** has a password sign-in, the owner included: PocketBase's auth-with-password on `users` answers `403` "Sign in with Yard.". The setup claim link, which makes the owner once, still starts a session.

## The household workspace

`POST /api/setup/claim` creates, besides the owner's "Personal" workspace, a shared workspace named after the household (`workspaces.isHousehold`, hidden), owned by the owner. See [setup.md](setup.md).

## Database admin

Under Yard the PocketBase superuser is not the owner: it does not mirror the owner's e-mail or password and does not exist until the owner switches *Database admin* on in Yard, which pushes a generated password. Its e-mail is always `dbadmin@drift.yard.local`. It and its tokens, like `/_/`, work from home and Tailscale addresses only. `DRIFT_RESET_ADMIN_PASSWORD` sets its password from the host, creating it if needed (it changes nobody's app password). Trade-off: when Yard is down nobody can start a new Drift session; recovery is from the host.

## The gate

With Yard's gate on, Drift is reachable on a public name through Yard's proxy. Yard pushes the names with `PUT /api/suite/config`.

- **Host matching.** The request's `Host` (Yard's proxy keeps the original) is lowercased, a trailing dot and `:443` are dropped, and it is compared with the host of each public origin. `X-Forwarded-Host` counts only when the connecting peer is a loopback address.
- **Info.** On a public Host `GET /api/suite/info` answers `yardUrl` = `signinUrl` and `public: true`. The sign-in page then goes straight to *Continue with Yard* once per tab (a `sessionStorage` flag, so a refusal does not loop); the button stays for a retry. `redirect_uri` is `window.location.origin` plus `/suite/callback`, i.e. the public origin.
- **Superuser.** `/_/` and every superuser token or sign-in answer `404` on a public Host, from any client address (a second layer behind Yard's proxy). The home-address rule for other hosts is unchanged. Under Yard, an address inside a `homeNets` prefix pushed with `PUT /api/suite/config` also counts as home (the owner's LAN has a global IPv6 prefix); the public-Host `404` is unchanged.
