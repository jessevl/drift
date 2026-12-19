# Third-party notices

Drift is licensed under the AGPL-3.0 (see [LICENSE](LICENSE)). This file lists the third-party material stored in this repository, with its licence and source. Packages that Go and npm download are listed in `backend/go.mod` and `frontend/package.json` and carry their own licences.

## Code and binaries

| What | Where | Licence | Source |
| --- | --- | --- | --- |
| libde265 1.1.3, an HEVC decoder, compiled to WebAssembly | `backend/internal/thumbs/hevc/hevc.wasm.gz` | LGPL-3.0, text in `LICENSE.libde265` beside it | <https://github.com/strukturag/libde265> |
| ThumbHash encoder, adapted from go-thumbhash 1.1.0 by Nicolas Martyanoff, a port of ThumbHash by Evan Wallace | `backend/internal/thumbs/thumbhash.go` | ISC, text in `backend/internal/thumbs/LICENSE-thumbhash`; ThumbHash is MIT | <https://github.com/galdor/go-thumbhash>, <https://github.com/evanw/thumbhash> |
| Modules ported from Planneer, by the author of Drift | Files with a `Ported from planneer@...` or `Based on planneer@...` line | AGPL-3.0 | <https://github.com/jessevl/planneer> |

You can rebuild or replace libde265: `scripts/wasm/build-hevc.sh` downloads the pinned source and toolchain, checks their SHA-256 and writes the module again. The build is reproducible, and `--verify` compares it with the committed file. `scripts/wasm/hevc-shim.c` is Drift's own.

## Data

| What | Where | Licence | Source |
| --- | --- | --- | --- |
| Country, region and sea polygons, simplified | `backend/internal/places/geo.bin.gz` | Public domain | [Natural Earth](https://www.naturalearthdata.com/), 1:50m |
| Map outline, simplified | `frontend/public/map/world-outline.json` | Public domain | [Natural Earth](https://www.naturalearthdata.com/), 1:50m land and 1:110m borders |
| Cities, countries and region names | `backend/internal/places/cities.tsv.gz`, `countries.tsv`, `admin1.tsv.gz` | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | [GeoNames](https://www.geonames.org/), reduced to the columns Drift uses |
| Lightroom presets of EmulsionPresets | `third_party/emulsion-presets`; converted into `shared/looks` and `frontend/src/generated/looks.ts` | MIT, text in `third_party/emulsion-presets/LICENSE` | <https://github.com/peva3/EmulsionPresets>, commit `0cdb71c` |

`scripts/update-places.sh` and `scripts/build-geodata.go` rebuild the place data; `make looks-import` converts the presets.

## Test files

| What | Where | Licence | Source |
| --- | --- | --- | --- |
| Portrait of the Apollo 11 crew | `backend/internal/faces/testdata/parity/crew.jpg`, `crew.webp` | Public domain, a work of the US government | NASA, photo S69-31740 |

The other test pictures, documents, sounds and videos are made by the scripts beside them (`backend/internal/thumbs/testdata/heic/generate.sh`, `frontend/e2e/fixtures/preview/generate.mjs`) or by the encoders these name.

## Photos in the screenshots

The sample photos in `docs/` come from [Unsplash](https://unsplash.com/license) through Lorem Picsum.

## Names

Film and product names in the photo looks belong to their owners. They say which film a look imitates; their makers have no connection with Drift.
