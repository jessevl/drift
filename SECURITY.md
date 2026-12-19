# Security policy

## Supported versions

Only the latest release receives security fixes. Releases are listed on [GitHub Releases](https://github.com/jessevl/drift/releases); the image is `ghcr.io/jessevl/drift`.

## Reporting a vulnerability

Report it privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability**. Please do not open a public issue or pull request for a security problem.

Include the version, what you did, what happened and what you expected. A proof of concept helps.

## What to expect

You get an acknowledgement, then a fix in a new release, and a security advisory on GitHub that credits you if you wish. If a report turns out not to be a vulnerability, you get the reasoning.

## Security model

- **The first account owns the server.** The owner is also the PocketBase superuser with the same e-mail and password, so the owner can read and change every user's data through PocketBase's API. Sign-up is closed by default and never creates the owner: a new server prints a one-time owner link (24 hours, fresh at every start while there is no owner), or takes `DRIFT_ADMIN_EMAIL` and `DRIFT_ADMIN_PASSWORD`.
- **The database admin only works from home.** A superuser sign-in, a superuser token or `/_/` from a public address is refused with 403; loopback, private ranges, link-local and the tailnet (100.64.0.0/10) are allowed. Behind your own proxy set `DRIFT_TRUSTED_PROXY_HEADERS`, or every client looks local; from outside use an SSH tunnel.
- **Drift is meant to sit behind a reverse proxy with HTTPS.** Rate limits are keyed by client address, so the proxy must pass it on and PocketBase's trusted-proxy headers must be set (see [deploy/README.md](deploy/README.md)).
- **PocketBase's admin UI is off** outside development unless `DRIFT_ALLOW_ADMIN_UI=true`.
- **Public links store only a hash.** A link's token is shown once; a copy of the database does not leak working links. Links can have a password, an expiry and a download limit. "View only" hides downloads but is not copy protection.
- **WebDAV uses app passwords**, each with a rate limit, instead of the account password.
- **Office files are edited in the browser.** The document editor runs as WebAssembly in the page (the CSP allows `'wasm-unsafe-eval'`, never `eval`), fetches nothing from outside Drift's origin, and saves through Drift's authenticated API under a per-file lock. No other origin is framed.
- **Dependencies are scanned** with `govulncheck` and `npm audit`; how they run is in [docs/operations/SECURITY.md](docs/operations/SECURITY.md).
