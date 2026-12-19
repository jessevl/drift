# Shared definitions

Data that both the Go backend and the TypeScript frontend must agree on. Edit the source files here and run `make gen`; `make check` fails when the generated files are stale.

| File | What it defines | Generated into |
| --- | --- | --- |
| `item-types.json` (schema: `item-types.schema.json`) | The item type registry: extension, storage, MIME, package format, sync policy, glyph, flags | `backend/internal/types/generated.go`, `frontend/src/generated/itemTypes.ts` |
| `smart-fields.json` | The smart-folder field catalog | `backend/internal/smart/fields_generated.go`, `frontend/src/generated/smartFields.ts` |
| `smart-sentences.json`, `smart-conformance.json` | Fixtures that the Go and TypeScript rule sentences, parsers and local evaluators must reproduce | tests only |
| `base-query-vectors.json` | Filter and sort cases for base queries, run in Go and TypeScript | tests only |
| `formula-functions.json` | The formula functions: names, aliases, arguments, result type rules, one line of docs and an example | `backend/internal/bases/formula/manifest_generated.go`, `frontend/src/generated/formulaFunctions.ts` |
| `formula-vectors.json` | Formula cases (values, error codes, dates, related rows, result types, rollups), run in Go and TypeScript | tests only |
| `formula-cell-vectors.json` | How a stored cell reads in a formula (Go `fieldInfo.valueIn`, TypeScript `cellToValue`) | tests only |

See [docs/architecture.md](../docs/architecture.md) for how the registry is used, and [CONTRIBUTING.md](../CONTRIBUTING.md) for adding a type.
