# Memories and places

Everything here is computed on the server from the media index, offline and without machine learning. All endpoints need a signed-in workspace member (`401`/`403` otherwise).

## Places

- **GPS** is read by the `extract` job (and the `media-gps` backfill for older files) into `items.lat` and `items.lon` (WGS84). JPEG and TIFF read the EXIF GPS IFD; HEIC, AVIF, WebP and PNG reuse the EXIF block search of the capture date; MP4 and MOV read the ISO 6709 string of the `©xyz` atom or the `com.apple.quicktime.location.ISO6709` key. Positions of (0, 0) and out-of-range values are rejected. PocketBase number columns cannot be NULL, so **"no position" is (0, 0)**; `idx_items_gps` (`workspace, lat, lon`) holds the rows where `lat != 0 OR lon != 0` (and `deleted = ''`), and queries repeat that condition verbatim.
- **`meta.place`** stores ids, not words: `{"geonameId": 2267057, "admin1": "PT.14", "cc": "PT", "distKm": 0, "level": "city", "source": "bundled", "v": "1"}` (`sea` instead of a city for a marine area, `cell` when a street service is set). `level` is `city` (the most populous city of the country within 25 km of the position), `near` (no such city: the closest city of the country within 100 km, `distKm` rounded), `region` (far from every city), `country`, or `sea`. The country and region come first, from point-in-polygon tests on the embedded Natural Earth 1:50m borders, and the city must be in that country (a photo in Annemasse is not "Geneva"). A position nothing can name keeps its coordinates and has no `place`. `v` is the geocoder version (rules, embedded data, installed pack, whether a street service is set). Older values (`"Lisbon, Portugal"` and `{"city", "country"}`) are still read and shown as written until the relabel rewrites them. `meta.geo = 1` marks a file whose position was read (the backfill skips it).
- **Labels are built when read**, in the viewer's language (first `Accept-Language` language the installed places pack has names for, else English): day headers `Sintra, Portugal` / `Near Évora, Portugal` / `Alentejo, Portugal`, the info panel `Sintra · Lisbon · Portugal` (a street or landmark first when a street service answered), month cards and trip titles `Sintra`. Installing a pack or switching language therefore rewrites no item. A city that only an uninstalled pack knew degrades to its region or country.
- **`geo-relabel`** walks `idx_items_gps` (keyset cursor `lat, lon, rowid`, 1,000 photos per run per workspace, never opening a file) and rewrites `meta.place` whenever the stored `v` differs from the current geocoder version. It is queued at start-up when the version changed (the first start after an upgrade), and after a pack was installed or removed or a street service was set or cleared. A second run changes nothing.
- **The tables.** Embedded: GeoNames `cities15000` (about 26,000 cities, with `geonameId` and first-level division code) 0.8 MB gzipped, the Natural Earth 1:50m country (238), admin-1 (294 regions, only the larger countries: the United States, Canada, Brazil, Australia, Russia, China, India and a few more, elsewhere the region of the closest city stands in within 150 km) and marine (115) polygons 0.27 MB, and the GeoNames `admin1CodesASCII` names 0.05 MB. The optional [`places` pack](packs.md) replaces the city table with `cities1000` (about 170,000 places) and adds localized names. Refresh the embedded data by hand with `scripts/update-places.sh` (cities, countries) and `go run ../scripts/build-geodata.go` from `backend/` (polygons, region names); nothing is fetched at runtime. Data: [GeoNames](https://www.geonames.org), CC BY 4.0; [Natural Earth](https://www.naturalearthdata.com), public domain.

### `GET /api/places/search?q=&limit=`

Cities by name (diacritics and case ignored, prefix matches first, most populous first). `limit` defaults to 8, at most 25. Response `200`: `{"places": [{"city", "country", "countryCode", "lat", "lon", "population"}]}`.

### `GET /api/media?...&places=1`

The Places chip: only photos and videos with a position. Works with `GET /api/media/summary` too.

### `GET /api/media/places?workspace=&by=day|month&from=YYYY-MM-DD&to=YYYY-MM-DD`

Place names of geotagged photos grouped by day (`2026-05-12`) or month (`2026-05`), most photos first: `{"groups": {"2026-05-12": [{"place": "Lisbon, Portugal", "count": 9}]}}`. The names are built here from the stored ids in the viewer's language (`Accept-Language`; the answer varies on it), and photos 3 km and 9 km from the same city count together. Positions without a name are left out. At most 400 days or 60 months per call; `400` for a bad range. The day headers and the Months cards of Photos use it.

## Memories

`internal/memories` builds a `memories` row per card. A memory stores no photo list: its `rules` (`{version, from, to, near?, noScreenshots, order, day?}`) are evaluated against `idx_items_media` (`from` inclusive, `to` exclusive, `near` a bounding box). They stand in for a smart-folder rule document and map one to one onto `taken between`, `place near` and `not screenshot`.

| Kind | Rule |
| --- | --- |
| `on-this-day` | Photos within one day of a calendar day's month and day in earlier years, by their local capture time (`idx_items_media_md_local`); one memory per year with at least 3 photos, the 3 most recent years. Key `on-this-day:YYYY-MM-DD`. Generated for the server's (UTC) yesterday, today and tomorrow, so every zone from UTC-12 to UTC+14 has its card; `rules.day` says which `MM-DD` a card is for, and it is shown only on that day in the viewer's zone. |
| `trip` | Geotagged runs more than 50 km from home (the busiest 0.5 degree cell of the last 12 months, 20 geotagged photos needed), gaps under 36 hours, at least 2 calendar days and 10 photos. Title: the city of the median position (the closest within 150 km, never "Near ..."), the region when the run spans several cities of one, or the two most frequent cities when the run crosses countries. Key `trip:YYYY-MM-DD_YYYY-MM-DD`; the 40 most recent are kept. |
| `highlights` | The last 12 complete months and the current one after day 20, with at least 40 photos and videos that are not screenshots. Key `highlights:YYYY-MM-DD_YYYY-MM-DD`. |

The story order of Highlights is computed when opened (30 photos at most): favourites (of any member) first, then a round robin over the days, skipping near-duplicates (stored `thumbHash` within a mean difference of 1.5 per byte) and keeping videos to one in five. Times are local capture times (`takenLocal`, the photographer's wall clock: `takenAt` plus `takenOffset`, or `takenAt` itself while the offset is unknown), so Highlights months and On this day follow the day a photo was taken on. The viewer's zone, which decides what "today" is, is `users.timezone` when set (Settings › Profile, Time zone), else the `X-Drift-TZ` request header (the browser's IANA name, sent by the app on memories requests), else the server's zone; an unknown name falls through to the next source.

Score: a recency bonus (+3 for On this day, else `2·exp(-ageDays/120)`) + `ln(count)` + the favourite share. A row is rewritten when a key's `itemCount` changed or its cover left the trash; otherwise only its score moves and `hiddenBy` stays. Keys no longer generated are deleted.

**When it runs:** a `memories` job per workspace at start-up, nightly (`10 3 * * *`, server time), and 5 minutes after the last of a batch of 20 or more photos finished extraction. One run for 300,000 photos takes about 0.2 s.

### `GET /api/media/place?workspace=&item=`

The place of one photo for the info panel, in the viewer's language: `{"label": "Sintra, Portugal", "info": "Rua Augusta · Sintra · Lisbon · Portugal", "level": "city", "source": "bundled"}`. `info` starts with the street or landmark when a street service (see [packs.md](packs.md)) answered for the photo's cell. `404` when the photo has no place, `403` for a non-member.

### `GET /api/memories?workspace=&all=1`

The cards for the caller: not hidden by them, with a live cover, the On this day of today in the viewer's zone only, best first and never two of one kind in a row while another is available; at most 8, or 100 with `all=1`. `ETag` from the workspace's memory and media revisions, the user and the date in the viewer's zone (`304` supported).

```json
{ "memories": [ { "id": "…", "kind": "trip", "kicker": "Trip", "title": "Lisbon, May 2026", "cover": { /* tiles item */ }, "itemCount": 214, "startAt": "2026-05-09 00:00:00.000Z", "endAt": "2026-05-17 00:00:00.000Z" } ] }
```

### `GET /api/memories/{id}/items?cursor=&limit=`

`{"memory": {…without cover}, "items": [tiles…], "nextCursor": …}`: the memory's photos oldest first (keyset cursor on `takenLocal, id`), or the story selection for Highlights (cursor is an offset). `limit` defaults to 120, at most 500.

### `POST /api/memories/{id}/hide`

Adds the caller to `hiddenBy` (idempotent). `204`.

### `POST /api/memories/refresh?workspace=`

Runs the generation for the workspace now (what the job does) and answers `{"memories": <count>}`. Used by the tests and available to any member.

### `POST /api/memories/{id}/save-album`

`{"snapshot": false}` makes a smart album (see [albums.md](albums.md)) whose rules are the memory's: `taken` between its days and, for a trip, `place` near the middle of its area (radius to the box corner plus 1 km). `{"snapshot": true}` makes a manual album holding the memory's photos (its story selection for Highlights), up to 5,000. The album is named "<kicker> · <title>" at the workspace root; the answer is `{"id"}`. A smart album cannot say "not a screenshot" (no such rule), so it may include screenshots of those days; a snapshot does not.

There are no People or Before/after memories: they would need models.
