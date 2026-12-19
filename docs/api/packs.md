# Data packs and Photos server settings

Large optional data (a bigger place table, the face models) is not in the image. The **server owner** (the user with `users.owner`, not a workspace role) downloads a pack from Settings › Photos, or puts the files in `DRIFT_PACKS_DIR` when the server cannot reach the internet. **Drift never downloads a pack on its own**: an install starts from a button and the button shows its size first. Every endpoint here needs a signed-in user; `/api/packs/*` answers `403` to anyone but the server owner.

## Manifest

A pack is a manifest in code (`internal/packs`, registered by the package that reads the pack):

```json
{ "name": "places", "title": "…", "description": "…", "version": "2026-11-10", "licence": "CC BY 4.0",
  "attribution": "Place names: GeoNames (geonames.org), CC BY 4.0", "languages": ["de", "fr"],
  "files": [ { "name": "cities1000.zip", "url": "https://…", "sha256": "…64 hex…", "size": 11091499 },
             { "name": "alternateNamesV2.zip", "url": "https://…", "sha256": "…", "size": 205195024, "needs": "languages", "transient": true } ] }
```

`name` and `version` are plain tokens, file names have no path, every file has an http(s) `url` and either a pinned `sha256` with an exact `size` (face models) or is **unpinned upstream data**: `"unpinned": true` with `minSize`, `maxSize` and a nominal `size` (progress, the size shown before the download) and no digest. Upstream files that are rebuilt under a fixed address (GeoNames dumps) cannot be pinned, so an unpinned file is verified by the byte range and by the pack's content check (`Service.SetCheck`: parse the download, check the format and plausible row counts); a pack with an unpinned file and no check fails its install. The SHA-256 Drift computed for every file is stored in `packs.digests` and returned as `digests` in `Info`. A pinned file that does not match stays a hard, unretried failure; a manifest that breaks these is refused at start (logged, Drift still starts). `needs: "languages"` files are only fetched when the install asks for languages. `transient` files are verified, handed to the pack's processor and deleted (the places pack turns the 195 MB alternate-names dump into one small `names.<lang>.tsv.gz` per language).

## Where files live

`pb_data/packs/<name>/<version>/` (with a `pack.json` that records the manifest, the options and the time). An install writes to a hidden `.installing-<version>` directory and renames it when every file matched its digest, so a pack is never half installed and a failed install leaves nothing behind. Older versions of the pack are deleted after a successful install. The `packs` table holds `name`, `version`, `state` (`installing`, `installed`, `failed`), the options, the bytes on disk, the error and the job id.

| Variable | Effect |
| --- | --- |
| `DRIFT_PACKS_DIR` | A directory of files placed by hand: `<dir>/<name>/<version>/<file>` or `<dir>/<file>`. The install copies and verifies them exactly like a download, and uses the network only for files that are not there. |
| `DRIFT_PACKS_URL` | Replaces the base of every download: `<base>/<name>/<version>/<file>` (a mirror). Unset, the manifest's upstream URLs are used. |

## `GET /api/packs`

`200 {"packs": [Info], "offlineDir": bool, "mirror": bool}`. `Info` is the manifest plus `state` (`available`, `installing`, `installed`, `failed`), `installedVersion`, `installedAt`, `options` (`{"languages": ["de"]}`), `error`, `bytes` (on disk), `done` and `total` (bytes fetched and expected while installing) and `offlineFiles` (names found in `DRIFT_PACKS_DIR`). Poll it while a pack is installing.

## `POST /api/packs/{name}/download`

Body (optional): `{"languages": ["de", "fr"]}` (ISO 639-1 codes the manifest lists; others are dropped). Queues the `pack-download` job and answers `202` with the `Info`. `404` for an unknown pack, `409` while it is already installing. The job streams each file, counts bytes against the manifest's `size` (a longer file is cut off), checks the SHA-256, runs the pack's processor and installs. A digest or size mismatch (for unpinned files: a size outside the range, or a failed content check, error "failed validation") fails the install at once (`state: "failed"`, `error` says which file) and is not retried; a network error is retried twice with backoff, then fails.

## `POST /api/packs/{name}/remove`

Deletes the pack's files and row; `200` with the `Info` (state `available`). `409` while installing. Removing the places pack puts the embedded table back and relabels (below).

## `GET /api/photos/settings`, `PUT /api/photos/settings`

Server-wide Photos settings. `GET` (any signed-in user): `{"canManage": bool, "service": {"enabled": bool, "url"?, "kind"?, "cachedCells"?}, "basemap": {"mode": "osm"|"outline"}}`; only the server owner's answer carries the service address, kind and cache size. `PUT` (server owner, else `403`) takes either or both of `{"service": {"url": "https://nominatim.example.lan", "kind": "nominatim"|"photon"}}` (an empty `url` turns it off and forgets what it answered) and `{"basemap": {"mode": "osm"|"outline"}}`; `400` for a bad value. Saving a changed service queues a `geo-relabel` run (refs gain or lose their cache cell) and, when on, a `geo-service` run.

The map background: `osm` (the default, also what an unreadable or old value reads as) draws OpenStreetMap's raster tiles, which the viewer's browser loads from `https://tile.openstreetmap.org/{z}/{x}/{y}.png`; the page's Content-Security-Policy allows exactly that host in `img-src`, and "© OpenStreetMap contributors" is always shown on the map. `outline` draws the bundled Natural Earth outline (`/map/world-outline.json`, fetched only in this mode) and the browser makes no map request.

## Place pack

The `places` pack (`internal/places/pack.go`) is GeoNames `cities1000` (about 170,000 places, CC BY 4.0) and, when languages are chosen, `alternateNamesV2` filtered to those languages for every city, region and country. **The upstream dumps are rebuilt daily**, so both files are unpinned: `cities1000.zip` must be 4 to 64 MB and parse as a GeoNames table of at least 100,000 places with valid positions and country codes; `alternateNamesV2.zip` must be 80 MB to 1 GB with at least a million well-formed rows. The computed SHA-256 is recorded in the pack row. `DRIFT_PACKS_DIR` and `DRIFT_PACKS_URL` work as before.

## The street-name service (tier 3)

Off by default. With an address set (a self-hosted [Nominatim](https://nominatim.org) or [Photon](https://github.com/komoot/photon)), the `geo-service` job asks it for the street or landmark of each ~100 m cell of photo positions, one request a second, sending only the cell's centre (three decimals of a degree, never an exact position, a file name or an id), and keeps the answers in `geo_cache` (`cell`, `data`, `source`, `fetched`). The answer only adds a line in front of the place in the info panel (`GET /api/media/place`); city, region and country never come from it. The job runs after the address is saved (it queues itself until every cell is answered) and nightly at 03:40 for photos added since; a failed request (a 429 or a 5xx) is retried with the queue's backoff.

## No face models pack

Faces need no pack: Compass finds them ([compass.md](compass.md)). On start the server removes the directory and row of a `faces` pack if it finds one (`packs.Service.Forget`).
