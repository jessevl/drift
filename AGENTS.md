# Rules for contributors and coding agents

These rules apply to people and to coding agents alike. [CONTRIBUTING.md](CONTRIBUTING.md) has the how-to.

## Project

Drift is a self-hosted, offline-first workspace where everything is a file: folders, pages (`.dpage`), task lists (`.dtasks`), whiteboards (`.dboard`), bases (`.dbase`), smart folders (`.dsmart`), albums (`.dalbum`) and uploaded files. Go and PocketBase on the server, React and TypeScript in the browser on the [Frameer](https://github.com/jessevl/frameer) UI kit, one Docker container. License: AGPL-3.0.

## Layout

| Path | What it holds |
| --- | --- |
| `backend/cmd/drift` | The program; only wires packages together |
| `backend/internal/<area>` | Go packages, one per area |
| `backend/migrations` | Database migrations |
| `frontend/src` | The app; its folders are described in the [architecture](docs/architecture.md#frontend) |
| `frontend/e2e` | Playwright specs, fixtures and screenshots |
| `frontend/frameer` | The UI kit and Go kit, a git submodule |
| `shared` | Definitions that Go and TypeScript share; `make gen` generates code from them |
| `scripts`, `deploy`, `docs` | Tools, deployment files, documentation |

Read [docs/architecture.md](docs/architecture.md) for the data model and the rules behind it, [docs/design/README.md](docs/design/README.md) for the interface and [docs/api/](docs/api/README.md) for the endpoints. When a document and the code disagree, the code says what exists; fix the document.

## TypeScript and React

- **Strict types.** No `any`, `@ts-ignore` or `@ts-expect-error`, except for Slate and Excalidraw interop with a comment that says why. No non-null `!` on data from the network or IndexedDB.
- **Named exports only**, except where a tool requires a default export (route files, lazy chunks).
- **Feature code never imports from another feature.** It goes through `src/items`, `src/stores`, `src/sync` or `src/lib`. Shared item UI lives in `src/items`.
- **Files** stay under 400 lines where possible; 600 is the limit.
- **Item types come from the registry** (`src/items/registry.ts`). Never write `if (item.type === 'page')` outside a type's own module; add a registry capability.
- **State.** One concern per Zustand store in `src/stores`. Selectors are pure and tested. Components never call PocketBase; they go through `src/api` or the sync engine.
- **Styling** uses Frameer's tokens only: no new hex colors, shadows or radii. Coral marks actions, the current item and selection, and nothing else.
- **Accessibility.** Real buttons, links and labelled inputs; an `aria-label` on every icon-only button; text contrast of at least 4.5:1 in both themes; everything reachable by keyboard.
- **Scrolling views** use `stageScroll` and `STAGE_SCROLL`, so the docked bar does not hide their top.
- **Bundle.** Viewers, editors, Excalidraw, charts, the map and the settings pages are lazy chunks. Check the size before adding a static import to the entry chunk.
- **Never copy a Frameer module into the app.** Add what is missing to Frameer and update the submodule.

## Go

- Handlers and hooks take `core.App`, not `*pocketbase.PocketBase`.
- Code that the apps of the suite share comes from Frameer's Go kit (`github.com/jessevl/frameer/go`). Change it there.
- `CGO_ENABLED=0` must keep working.
- Wrap errors with context: `fmt.Errorf("move item %s: %w", id, err)`. Never call `log.Fatal` outside `main`.
- Every handler for a workspace starts with `workspaces.RequireMember` and returns its error as is.
- Hot paths use `app.DB()` with bound parameters. Never build SQL from user input.
- Every endpoint and hook has a test against a temporary app (`internal/testutil`). A query that must be fast has a query-plan test.

## Data rules

- `parent` is a folder id or `''`, never NULL.
- `path` is written only by the server.
- Names are unique per folder, ignoring case. A conflict gets a " (2)" suffix, never a silent overwrite.
- Counters change by deltas, never by `COUNT(*)` on write.
- Blobs are immutable and addressed by content.
- `doc` never appears in listings or realtime payloads, and rows of bases never appear in item listings.
- Migrations are append-only and idempotent. Never edit a merged one.

## Generated files

Never edit `src/generated/`, `backend/internal/types/generated*.go`, `backend/internal/smart/fields_generated.go` or `backend/internal/bases/formula/manifest_generated.go`. Edit the source in `shared/` and run `make gen`.

## Comments and docs

- Comments say why, in the present tense. The code says what.
- Every file starts with a header: `@file`, `@description`, and `Used by` for shared modules.
- No decision numbers, dates or history in code or docs. Git has the history.
- Examples use neutral names and domains such as `example.com`.
- Keep the `Ported from planneer@a73f6b2:<path>` lines; they give the origin of the code.
- Docs change together with the code they describe.

## Dependencies

- Ask in the issue or pull request before adding one, with the reason, the size and the licence. Licences must be compatible with the AGPL-3.0: MIT, BSD, Apache-2.0, ISC, and MPL-2.0 for development tools.
- LGPL-3.0 is allowed for a codec compiled to WebAssembly, when its build script is in `scripts/wasm/`, the build is reproducible and a test checks the committed hash, so anyone can replace the codec.
- Pin exact versions, choose releases at least two weeks old, and commit lockfiles. A release that fixes a vulnerability Drift reaches may be taken at once.
- List committed third-party material in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Commands

| Command | What it does |
| --- | --- |
| `make dev` | Backend on :8090, frontend on :3000 |
| `make check` | Everything that must pass: types, lint, dead code, unit tests, Go checks and tests, generated files, build. `make check-frontend`, `check-frontend-test`, `check-backend` and `check-scripts` are its parts. |
| `make e2e` | The Playwright suite |
| `make e2e-visual` | The screenshot tests, in Docker |
| `make bench` | Benchmarks and query plans on a million items |
| `make gen` | Regenerate code from `shared/` |

While you work, run the checks for what you touch (`npx vitest run <files>`, `go test ./internal/<pkg>/...`, one Playwright spec) and `make check` at the end. The full e2e suite takes long; run it for changes that reach across the app.

## Commits and pull requests

- Branch from `main`: `feat/...`, `fix/...`, `docs/...`, `test/...`.
- Conventional Commits with the area as scope: `feat(items): add move endpoint`. Each commit builds and passes `make check`.
- Never commit secrets, `pb_data/`, built files or `node_modules`.
- Never skip, delete or weaken a test to get green.
- A commit subject with `[release]`, `[minor]` or `[major]` starts a release. Do not write these markers otherwise.
- When the task is unclear, or needs a dependency or schema change it does not name, ask in the issue or pull request first.
