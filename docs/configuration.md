# Configuration

Environment variables of the Drift process. Everything is optional. [deploy/docker-compose.yml](../deploy/docker-compose.yml) passes the common ones through; add the others to its `environment:` when you need them.

| Variable | Effect |
| --- | --- |
| `DRIFT_SERVER_NAME` | How the sign-in screen names the server (default: the host the browser used). |
| `DRIFT_REGISTRATION_CLOSED` | Self-service sign-up is closed unless this is `false`. Even when open, nobody can sign up before the owner exists. Superusers can still create users. |
| `DRIFT_PUBLIC_URL` | The address people reach Drift at (`https://drift.example.com`); the links in verification and new-address e-mails start with it. SMTP is set in PocketBase's settings. |
| `DRIFT_CONTACT` | How to reach whoever runs the server (an e-mail address or a line of text); the sign-in page shows it under "Ask for an invite". |
| `DRIFT_ADMIN_EMAIL`, `DRIFT_ADMIN_PASSWORD` | Create the owner (the first user, who is also the PocketBase superuser with the same e-mail and password) when both are set, the database has no users and `DRIFT_SETUP_TOKEN` is not set. On a database with users they do nothing. Without them (and without a setup token) a server with no owner prints the one-time owner link at start. |
| `DRIFT_RESET_ADMIN_PASSWORD`, `DRIFT_RESET_ADMIN_EMAIL` | Set the password (8 characters to 71 bytes) of the user with that e-mail, or of the owner when no e-mail is set, at start; the owner's superuser follows and every session of that account ends. Under Yard it sets the database admin's password instead (creating that superuser). Remove them afterwards: the start logs a warning, never the value. Yard sets them for "Reset the admin password". |
| `DRIFT_ALLOW_ADMIN_UI` | `true` serves PocketBase's admin UI (`/_/`) outside dev mode. |
| `DRIFT_DEFAULT_QUOTA_GB` | Storage limit per workspace in GB (fractions allowed). Unset means unlimited. |
| `DRIFT_JOB_WORKERS` | How many background jobs (thumbnails, extraction, copies) run at once. Default 2. |
| `DRIFT_S3_REDIRECT` | `1` sends downloads to pre-signed URLs when files are stored on S3 (configure S3 in PocketBase's settings). |
| `DRIFT_WEBDAV_RATE` | Requests per second one WebDAV app password may send. Default 200. |
| `DRIFT_UNSPLASH_ACCESS_KEY` | An [Unsplash](https://unsplash.com/developers) access key; turns on photo covers in the page cover picker. Without it the Unsplash tab explains how to set it up. [docs/api/unsplash.md](api/unsplash.md) |
| `DRIFT_PACKS_DIR` | A directory of data-pack files placed by hand (`<dir>/<pack>/<version>/<file>`) for servers without internet access; the install copies and verifies them. [docs/api/packs.md](api/packs.md) |
| `DRIFT_PACKS_URL` | Replaces the base of every data-pack download with a mirror laid out as `<base>/<pack>/<version>/<file>`. Unset, packs come from their upstream address. |
| `DRIFT_LINKED` | `<name>:<path>,...` read-only folders of the server's disk that Drive shows as linked folders (Yard adds the mounts and this variable). [docs/api/linked.md](api/linked.md) |
| `DRIFT_SUITE_APPS` | `Name=https://address,...` the suite apps installed next to Drift (Yard sets it and keeps it current); the rail's app switcher lists them. Without it there is no switcher. [docs/api/suite.md](api/suite.md) |
| `DRIFT_COMPASS_URL`, `DRIFT_COMPASS_TOKEN` | Where Drift finds Compass, for the AI features. Set here, they win over Settings › Compass. |
| `DRIFT_TRUSTED_PROXY_HEADERS` | Comma-separated headers the client address is read from behind a proxy, such as `X-Forwarded-For`. Saved into PocketBase's trusted-proxy setting at start. |
| `DRIFT_SETUP_TOKEN`, `DRIFT_YARD_URL`, `DRIFT_SUITE_SECRET` | Set by Yard: the one-time setup call, and sign-in with Yard's accounts. Leave them unset everywhere else. |
| `DRIFT_MEMORY_LIMIT_MB` | The soft memory limit of the Go runtime. `GOMEMLIMIT` wins over it. |
| `DRIFT_PPROF` | An address such as `localhost:6060` serves Go's profiler there. For developers. |
| `DRIFT_DEV` | Development mode (automigrate, open admin UI). Used by `make dev`. |
| `DRIFT_DEMO`, `DRIFT_DEMO_PASSWORD` | `1` creates a public demo user (`demo@drift.example`) with starter content that resets every night; the password defaults to `drift-demo`. |
| `DRIFT_FRONTEND_DIR` | Where the built app is served from. The Docker image sets it. |
| `DRIFT_WEBDAV_LOG` | `1` prints a line per WebDAV request. |
| `DRIFT_DOC_SNAPSHOT_IDLE` | Debugging and tests only. |

Behind a proxy, set `DRIFT_TRUSTED_PROXY_HEADERS` so the rate limits see real client addresses.

## The owner

Standalone, the owner is also the PocketBase superuser with the same e-mail and password, which reads and changes every user's data through PocketBase's API (its dashboard stays off unless `DRIFT_ALLOW_ADMIN_UI=true`). Self-service sign-up is closed by default and never creates the owner.

On a fresh server with no owner, Drift prints a one-time link at every start (`Open http://localhost:8090/claim/... to create the owner`, valid 24 hours, `DRIFT_PUBLIC_URL` is used when set); open it, give your e-mail address and a password, and you are the owner. Or start with `DRIFT_ADMIN_EMAIL` and `DRIFT_ADMIN_PASSWORD` set. Set `DRIFT_REGISTRATION_CLOSED=false` to let others sign up once the owner exists. Installed from Yard, the setup link creates the owner.

The superuser (and PocketBase's dashboard) only works from your home network, loopback and the tailnet: from a public address every superuser sign-in, superuser token and `/_/` request is refused with 403. Behind your own reverse proxy set `DRIFT_TRUSTED_PROXY_HEADERS` (for example `X-Forwarded-For`), otherwise every client looks like the proxy and counts as local; from outside, use an SSH tunnel.

[deploy/README.md](../deploy/README.md) covers the reverse proxy, recovery and backups.
