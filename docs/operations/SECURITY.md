# Dependency security

Two scans run before a release, from a clean checkout:

```sh
cd backend && go run golang.org/x/vuln/cmd/govulncheck@v1.1.4 ./...
cd frontend && npm audit --omit=dev
```

A finding in code Drift reaches is fixed before the release. `govulncheck` also names modules whose vulnerable code has no call path; those need no change.

The `overrides` in `frontend/package.json` replace vulnerable packages that Drift's dependencies ask for:

| Override | Why |
| --- | --- |
| `@excalidraw/excalidraw` > `nanoid` | Predictable ids, endless loops and an overflow in older 3.x releases |
| `@excalidraw/excalidraw` > `sass` | Drops `braces` (regular-expression denial of service); a build-time tool of the package |
| `@excalidraw/mermaid-to-excalidraw` > `nanoid` | The same faults in 4.x and early 5.x |
| `lodash-es` | Code injection and prototype pollution; also covers `chevrotain` and `langium` |
| `katex` | Bypass of the trust restrictions; also covers `mermaid` |
| `@xmldom/xmldom` | Faults in the version `epubjs` asks for |

`epubjs` stays at 0.3.x on purpose. Version 0.4 replaces `@xmldom/xmldom` with the deprecated `xmldom` 0.1.x, which has unfixed advisories of its own.
