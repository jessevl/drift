# Contributing

How to work on Drift. The code rules are in [AGENTS.md](AGENTS.md); read them first. They apply to people and to coding agents alike. Report security problems privately, as [SECURITY.md](SECURITY.md) describes, not in an issue. For how the system fits together, read [docs/architecture.md](docs/architecture.md).

## What to work on

Pick a fault from [docs/known-issues.md](docs/known-issues.md), an item from [docs/roadmap.md](docs/roadmap.md), or an open issue. For anything larger than a fix, open an issue first and say what you plan. The same goes for a new dependency or a change to the database schema. When you fix a known issue, delete its entry in the same change.

## Setup

Requirements: Go (the version in `backend/go.mod`; the toolchain downloads itself), Node 22 (`.nvmrc`), and Git with submodules. Docker is needed for the image, the screenshot tests and the restore drill.

```sh
git clone --recurse-submodules https://github.com/jessevl/drift.git      # or: git submodule update --init
cd drift
make dev                                          # backend :8090, frontend :3000
```

`frontend/frameer` is the Frameer UI kit (a git submodule). If something generic is missing from it (a hook, a token, a component), add it to Frameer and bump the submodule pointer in the same change; never copy a Frameer module into the app. Import from `@frameer/...`.

Sign up at <http://localhost:3000>. The PocketBase admin UI is at <http://localhost:8090/_/> in dev mode; the first user you sign up is the owner and signs in there with the same e-mail and password (the first run also prints an installer link). `drift seed-drive --items 56000 --wide-folder 50000` fills a data directory with a big workspace for performance work.

## Commands

| Command | What it does |
| --- | --- |
| `make dev` | Backend on :8090 and frontend on :3000 with an `/api` proxy (`scripts/dev.sh`) |
| `make check` | Everything that must pass before a commit: TypeScript typecheck (the app, the service worker and the Node-side config and e2e project), ESLint, `knip` (dead exports and dependencies), Vitest, `gofmt`, `go vet`, `go test ./...`, the script tests, the generated-file freshness check, and the frontend build |
| `make check-frontend`, `check-frontend-test`, `check-backend`, `check-scripts` | The four parts of `make check`. CI runs them as parallel jobs (Vitest in two shards through `VITEST_ARGS=--shard=1/2`). |
| `make e2e` | Playwright with one fresh backend per worker (an imported Planneer fixture each; the first also holds the seed user, with a 56,000-item workspace only for the `scale` project). Installs Chromium. |
| `make bench` | Go benchmarks and query-plan tests on the seeded 1M-item workspace (builds `backend/.bench` on the first run; read the budget table it prints) |
| `make gen` | Regenerate code from `shared/*.json` |
| `make docker-build`, `docker-run`, `docker-stop` | Build and run the image |

`make check` takes several minutes; Vitest respects `VITEST_MAX_WORKERS` if the machine is small. Run the narrower command while you iterate (`npx vitest run src/items`, `go test ./internal/items/...`).

### End-to-end tests

`playwright.config.ts` starts one backend per worker (`e2e/ports.ts`, `scripts/e2e-backend.sh`), each with its own data directory, so specs that run at the same time never share a user's data. `make e2e` builds the app first and then runs in two passes: the second holds the projects that load the machine (uploads, previews, whiteboards, PWA and scale) and runs them one by one.

Run one file with `cd frontend && npx playwright test e2e/pages.spec.ts --project=chromium`, after `npm run build` and a build of `backend/drift` (`make backend-build`).

| Variable | Meaning |
| --- | --- |
| `E2E_WORKERS` | Number of backends and workers (default 4) |
| `E2E_BACKEND_PORT`, `E2E_FRONTEND_PORT` | First backend port (8090, the others follow) and frontend port (3000) |
| `E2E_RETRIES` | Retries in `make e2e` (default 1) |
| `E2E_SEED_SCALE=1` | Seed the workspace of 56,000 items for the `scale` project |
| `E2E_TEST_PASSWORD`, `E2E_SEED_PASSWORD` | Passwords of the test users |

The suite signs in once (`e2e/global.setup.ts`) because the server limits password sign-ins. A spec that opens its own context takes the saved session from `e2e/ports.ts` (`DEMO_STATE`, `SEED_STATE`).

## Branches, commits and pull requests

- Branch from `main`: `feat/...`, `fix/...`, `docs/...`, `test/...`.
- Commits follow Conventional Commits, scoped by area (`feat(items): add move endpoint`, `fix(sync): drop stale snapshot`, `test(e2e): wait for Synced`, `docs: ...`). Each commit builds and passes `make check`; no "WIP" on a branch you open for review.
- Never commit secrets, `pb_data/`, binaries, `node_modules`, `.e2e-data`, or `debug.log` files.
- A pull request says what changed and why, names the issue it closes, and lists the checks you ran. Run the specs you touched for UI changes and `make bench` for changes to hot paths, and give its numbers. Add screenshots for UI changes.

## Continuous integration

Pull requests run `ci.yml`: only the jobs whose files changed, so a change to docs runs nothing heavy. Skipped jobs count as passed. The screenshot job runs only when started by hand. A push to `main` runs `check.yml`, a quick check.

## Releases

`.github/workflows/release.yml` runs the full CI, commits the next version to `VERSION`, tags it, publishes the image to `ghcr.io/jessevl/drift` and creates a GitHub release. It starts when:

- the subject line of a pushed commit contains `[release]`, `[minor]` or `[major]`;
- someone starts it by hand (Actions > Release > Run workflow);
- the nightly run finds commits since the last release that change more than docs.

The size of the bump follows the largest marker since the last release, otherwise it is a patch.

## Writing code

Read the rules in [AGENTS.md](AGENTS.md). The ones people forget:

- Every file starts with a header comment (`@file`, `@description`, and `Used by` for shared modules) that says why the file exists. Keep the `Ported from planneer@a73f6b2:...` lines of ported files.
- No `any`, no default exports (route files and lazy chunks excepted), no feature importing another feature, no `if (item.type === 'page')` outside a type's own module: add a registry capability.
- Styling uses Frameer tokens only; coral marks actions, the current item and selection. The rules are in [docs/design/README.md](docs/design/README.md).
- Counters change by delta; names are unique per folder; `path` is written only by the server; `doc` never leaves in listings or realtime payloads.
- Hot paths use bound parameters. Never concatenate user input into SQL.

### Adding an item type

1. Add the type to `shared/item-types.json` (extension with the `d` prefix, storage, MIME, package `format`, sync policy, glyph color and mark, flags such as `container`, `styleable`, `versioned`, `dedicatedView`) and run `make gen`. `make check` compares the generated files with the manifest.
2. Backend: add the type to the `type` select (and `system` if it has a system folder) in a new migration; a package validator in `internal/types/pkg` (`ValidateDoc`, round-trip tests); an item hook if the document needs validation or derived fields (excerpt, `docText`, `item_links`); copy, purge and export behavior if it owns rows; search text in `internal/preview`; WebDAV needs nothing beyond the registry. Add Go tests against a temporary PocketBase app.
3. Frontend: a glass icon kind (`frameer/src/icons/kinds.ts`, its file-family mapping in `items/glyphKinds.ts`; the colors come from the registry); registry slots in `src/items/registry.ts` (`View`, `Preview`, `Embed`, `actions`, `thumbnail`, `createDefaults`, `acceptsReference`); the merge rule for its `doc` (`docMergeOf`); a feature folder under `src/features/<name>/` and a route if it has a dedicated view; the create menu entry; Quick Look and embed support.
4. Document the contract in `docs/api/`, update `docs/product.md`, and add e2e coverage (open, edit, reload, move, download and re-upload).

### Adding a migration

Migrations live in `backend/migrations/`, run in file-name order, and are idempotent (a test runs each twice) with no down migration.

1. Take the next free three-digit number (`037_...go`). Two branches that need the same number use a letter suffix (`031a_`, `031b_`). Never fill the unused numbers (019, 021, 025, 027).
2. Register it in `init()` with `m.Register(RunXxx, nil)` and expose `RunXxx(app core.App) error` so tests can call it. Put the file header (`@file`, `@description`, `Used by`) on top.
3. Write index and `WHERE` clauses exactly as the query will use them (a partial index is used only when the query repeats its condition verbatim), and add a query-plan test for any index that serves a hot path (see `migrations/plans_test.go`; `testutil.ExplainPlan`).
4. Backfill existing rows inside the migration if the new column or table needs data, and test the backfill against a database created before the migration.
5. Add a migration test (fresh database and re-run), and update `docs/architecture.md` if the data model changed.

### Snapshot tests and masks

Screenshot tests call `toHaveScreenshot` and carry the `{ tag: '@visual' }` tag; every such test must have it. They run only in the official Playwright Docker image (the tag is pinned in `scripts/e2e-visual.sh`, which checks it against `@playwright/test` in `frontend/package.json`), because one baseline set serves everyone: a browser on your own OS renders text a little differently and would never match. Plain `make e2e` skips `@visual` tests unless `PW_VISUAL=1` is set, which the script sets inside the container.

- `make e2e-visual` compares against the baselines (`e2e/__screenshots__/<spec file>/<name>.png`, no platform folder). CI runs the same target in its own job, only when the workflow is started by hand (Actions > CI > Run workflow).
- `make visual-check` and `make visual-update` do the same in the same Docker image, but only for the visual specs that cover the paths changed against main (`scripts/visual-specs.sh`: a spec name prefix matches `frontend/src/features/<area>`; the drive area also runs the Photos, Memories and Albums specs; when a changed path is not covered by one spec, such as the shell, styles or a shared component, all of them run).
- `make e2e-visual-update` regenerates them. Run it only for a change you intend, then read the diff.
- Only the browser runs in the container (`--network host`); the backend runs on the host and serves the production build, started and stopped by the script. The container installs its own `node_modules` into the Docker volume `drift-e2e-node-modules` (redone when `package-lock.json` changes), because the host's may hold binaries for another OS. It needs Docker and a Linux host.
- Review a failure in the Playwright HTML report (`frontend/playwright-report`, uploaded by CI on failure; `npx playwright show-report` locally): it shows expected, actual and diff side by side. Review diffs, not every image; commit an updated PNG only when the diff is the change you meant.
- Keep screenshots to key screens: one per meaningful screen or state, light and dark only where the theme matters, desktop and phone only where the layout differs. Specs share the demo workspace, so the pass runs with one worker.

Anything that changes between runs must be hidden, not tolerated: load `dates-hidden.css` or `recent-hidden.css` as the screenshot's `stylePath` (they remove week strips, dates, the Recent strip and the storage figure, and paint avatars in one neutral fill because their hue hashes a user id that is new in every fresh database, while keeping layout stable), mask the status line, wait for fonts and for "Synced", and never rely on items a previous spec left behind. A snapshot that drifts between two clean runs is a bug in the spec; fix it rather than raising the pixel allowance. Axe scans run in the same specs in light and dark.

### Tests

New behavior has tests. Unit tests sit next to the code (`*.test.ts(x)`, `*_test.go`). Vitest runs `*.test.ts` in Node and `*.test.tsx` in jsdom; a `.ts` test that needs `window`, `document` or storage adds `@vitest-environment jsdom` to its header comment. Selectors have unit tests on fixture trees; every endpoint and every hook has a Go test against a temporary PocketBase app (`internal/testutil`, a copy of a database migrated once per test binary); performance-sensitive queries have a query-plan test that asserts index use; ported modules keep their tests. Never skip, delete or weaken an existing test to get green. Logic shared by Go and TypeScript (formulas, smart sentences, base queries) is pinned by the fixtures in `shared/`.

## Documentation

Docs describe the current state, in the present tense. An endpoint change updates `docs/api/`, a rule change `docs/architecture.md`, a change to the interface rules `docs/design/README.md`. The history is in git.

## Definition of done

- [ ] The change does what it set out to, and the known issue it closes is deleted.
- [ ] `make check` passes (and the relevant e2e specs, `make bench` for hot paths).
- [ ] New behavior has tests; no existing test was skipped, deleted or weakened.
- [ ] No dead exports (`knip` passes) and no new dependency without agreement.
- [ ] Docs are updated; generated files are regenerated, not edited.
