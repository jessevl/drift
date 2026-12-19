# Compass (AI features)

Drift's AI features run in **Compass**, the suite's local AI service (its contract: `compass/docs/api.md`). Drift's Go server is the only thing that talks to Compass; the browser talks to these endpoints. Everything here is optional: without Compass (no address, unreachable, or a feature it does not list in `GET /v1/capabilities`) the feature is simply absent, never greyed out, and every endpoint below answers as if there were nothing to show.

Configuration: `DRIFT_COMPASS_URL` (an address without a scheme, `compass:8040`, is read as `http://`) and `DRIFT_COMPASS_TOKEN` (env wins and locks the fields), else Settings › Compass (stored in `_params` as `drift_compass`).

## Features

| id | Needs in Compass's capabilities | What it does |
| --- | --- | --- |
| `pictures` | `embed.image` | Find photos by what is in them (palette group "By picture" and its Photos scope, Photos search). Background. |
| `meaning` | `embed.text` | Search by meaning (palette group "By meaning", below the exact matches). Background. |
| `rewrite` | text task `rewrite` | The AI menu on a page selection (one block or several): fix spelling and grammar, shorter, simpler, more formal, more casual, summarize; shown as a diff. On demand, streamed. |
| `translate` | text task `translate` | Translate ▸ in the AI panel: the chosen blocks in another language (en, nl, de, fr, es), block by block. Needs `rewrite` on. |
| `keypoints` | text task `summary` | Key points from "/": a sentence and up to a few bullets of the page above the line. Needs `rewrite` on. |
| `continue` | text task `continue` | Continue writing from "/": the next paragraph of the page above the line. Needs `rewrite` on. |
| `reshape` | text task `reshape` | Turn into List, To-dos or Table: the chosen blocks' facts in that shape, in their place. Needs `rewrite` on. |
| `faces` | `faces` | People: finding and recognising faces ([people.md](people.md)). Not switchable here (People has its own switch per workspace). |

## For every signed-in user

### `GET /api/compass`

`200 {"features": ["pictures", …], "pending": false}`: the features that may show now (Compass answers, lists what the feature needs, and the owner has not switched it off). `pending` is true while Compass is configured but did not answer or is still loading a model; the server then reads its capabilities again (every 15 s, and on this request when the last try is older than that), and the app asks again every 15 s until it is false. Otherwise the app reads it at start, every 10 minutes and when the tab returns. Machine text (`rewrite` and the panel's features after it) is also hidden for a person who chose "Hide AI text" (`users.preferences.hideAi`); that is the app's choice, the server does not filter it.

### `GET /api/compass/search?workspace=&q=&kind=meaning|pictures&limit=`

Member. `limit` 1 to 200 (default 8); `q` is cut to 200 bytes (on a character boundary) and needs two characters. Embeds the query with `X-Priority: now` and compares it with the workspace's stored vectors in memory. `200 {"items": [ItemResult + "score"]}` (the shape of [search-export.md](search-export.md), `match: "meaning"`, `snippet` the best passage for `meaning`). Any failure is an empty list.

- `meaning`: query as an e5 `query`, against passages of names, page text and extracted text. A passage matches when its cosine is at least 0.80 **and** at least 3.2 standard deviations above the mean cosine of all the workspace's passages for this query (the z rule applies from 50 passages; with fewer only the 0.80 floor does).
- `pictures`: query in the image model's text space against photo vectors; a photo matches when its cosine is at least 0.085 **and** at least 85% of the best match's.

Items in the trash are neither found nor counted (a trash, restore or purge makes the next search read the vectors again).

Photos' own search uses the same picture matches: `GET /api/media` and `GET /api/media/summary` with `q=…&pic=1`: the words match as before, **or** the item is among the picture matches (at most 200). With `pic=only` (the palette's Photos scope) only the picture matches are kept, still under the other filters (`kind`, `starred`, `screenshot`, `places`, `nolocation`, `person`), and none when no picture search of `q` is remembered. A query's picture matches are remembered for ten minutes after they were last read.

### `POST /api/compass/rewrite?workspace=`

Member. Body `{"mode": "fix" | "shorter" | "simpler" | "formal" | "casual" | "summarize", "blocks": ["…", …]}`: the chosen text of each text block in reading order (1 to 100 blocks, 20,000 bytes in all, at least one with text; `400` otherwise). Answers `text/event-stream`: `event: delta` `{"text": "<new piece>"}` while Compass writes (the blocks separated by blank lines), then `event: done` `{"blocks", "model"}` with one block for each block sent (`summarize`: exactly one), or `event: error` `{"message": "No rewrite this time"}` (Compass did not answer, or answered with another number of blocks). Compass rewrites the first 600 words and returns the blocks after them unchanged; the app asks for at most that. Nothing is applied: the page shows a diff and changes only when the person accepts.

### `POST /api/compass/write?workspace=`

Member. The AI panel's other actions. Body `{"kind", "blocks": ["…", …], "to"?, "title"?}`, `blocks` as for `rewrite` (1 to 100, 20,000 bytes in all, at least one with text; line breaks inside a block become spaces):

| `kind` | Feature | Compass task and input | `done` |
| --- | --- | --- | --- |
| `translate` | `translate` | `translate` `{text: blocks joined by blank lines, to}`; `to` one of `en`, `nl`, `de`, `fr`, `es`; every block needs text | `{"blocks"}`: one per block |
| `keypoints` | `keypoints` | `summary` `{title, text}` | `{"blocks": [sentence, point, …]}` |
| `continue` | `continue` | `continue` `{title, text}` (the page above the line) | `{"blocks": [paragraph]}` |
| `list`, `todo` | `reshape` | `reshape` `{to: kind, blocks}` | `{"blocks": [item, …]}` |
| `table` | `reshape` | `reshape` `{to: "table", blocks}` | `{"blocks": [], "rows": [[header…], [cell…], …]}`: at least two rows, at least two columns, all as wide |

Streams as `rewrite` (`delta`, then `done` with `model` too, or `error` `{"message": "No AI text this time"}` when Compass did not answer or answered in another shape: another number of paragraphs, a ragged or one-row table). `400` for an unknown `kind` or `to`, or blocks out of bounds. Nothing is applied: the app shows the result and changes the page only when the person accepts.

`404` from `rewrite` or `write` means the feature (of that `kind`) is off.

## For the server owner (`accounts.IsAdmin`)

### `GET /api/compass/settings?workspace=`

```jsonc
{ "url": "http://compass:8040", "tokenSet": true, "locked": false,   // locked: set by env
  "state": "off" | "connected" | "loading" | "unreachable", "error": "",
  "version": "0.1.0", "device": "cpu", "models": { "text": "Qwen3.5-4B", … }, "loading": [],
  "features": [{ "id": "pictures", "on": true, "supported": true, "switch": true }, …],
  "progress": { "pictures": { "done": 2, "total": 288 }, "meaning": {…} },  // of this workspace
  "night": { "start": 1, "end": 6 } }
```

### `PUT /api/compass/settings?workspace=`

Body `{"url"?, "token"?, "off"?: ["rewrite", …]}`. `409` when env locks the address and the body changes it. A new `url` without a `token` clears the saved token: the token is never sent to an address it was not entered for. Saving re-reads Compass's capabilities. Answers like `GET`.

### `POST /api/compass/test`

Body `{"url", "token"}` (either empty: the saved or env value; the saved token is used only with the saved address, so another address without a token is tried without one): tries `GET /v1/capabilities` without saving, within 10 s. `200 {"ok": true, "version", "device", "ms"}` or `200 {"ok": false, "error"}`.

### `POST /api/compass/catchup?workspace=`

Queues the whole backlog of the workspace now instead of at night. Answers like `GET /api/compass/settings`; `409` when no Compass is set up.

### `GET /api/compass/usage`

Settings › Compass, AI use. Passes on Compass's own count of what Drift asked of it, as Compass sends it (`GET /v1/usage` with Drift's token, so only Drift's use): for the last `24h` and `7d`, the totals and each function's (`text/summary`, `embed/text`, `embed/image`, `faces`, `speak`, …) requests, `ok`, `errors`, `cancelled`, `rejected`, `cached`, `preempted`, `items`, `tokens_in`, `tokens_out`, `compute_s`, `gen_s`, `tokens_per_s` and `latency` (`count`, `sum_ms`, `mean_ms`, `p50_ms`, `p95_ms`, `p99_ms`). Counts and timings only, never any input.

```jsonc
{ "app": "drift", "windows": { "24h": { "total": { "requests": 12, "errors": 0, "compute_s": 40.2, "latency": { "p50_ms": 420, "p95_ms": 2100, … }, … },
                                        "functions": { "embed/text": { … }, … } },
                               "7d": { … } } }
```

`404` when no Compass is set up or Compass does not count its use; `502` when Compass fails otherwise. `Cache-Control: no-store`.

## Background work

One `compass` job per workspace (concurrency 1, below thumbnails and People), woken 45 s after uploads, extractions and edits, reads only what changed in the last 48 hours; a night run (01:30, working until 06:00) reads everything else, and everything again after Compass's embedding model changed. Each call is `X-Priority: later`, and Drift sends one background request at a time (People's face scans share the same queue; a call waiting for its turn gives up when its job ends). Only Compass's own trouble ends a run: unreachable or a broken connection, `503` busy or loading, `401` or `404`; the run comes back 5 minutes later. Anything else fails only that item and the run moves on: a picture or a text that Compass rejects (`400`, `413`, `422`) is recorded in `ai_failures` as failed for good, and one that fails otherwise (a `500 model_error`, an answer that cannot be read, a storage or database error) is tried on the next runs, at most three times. Either way it is sent again only when it changes (a new version or edit) or the embedding model does. A batch that fails is sent again item by item, so only the item at fault is recorded. People's scan follows the same rule for faces (`faces` in `ai_failures`; [people.md](people.md)).

Results live in Drift's own tables, purged with their item:

- `ai_vectors` (float16 vectors per item and space, `text` chunks of 120 words with the name in the first, at most 12, and one `image` vector per photo) and `ai_done` (what was embedded, with the model and the item's stamp, so a changed item or model is read again);
- `ai_failures` (per item and task, `faces`, `image` or `text`: the stamp and model it failed at, how many times, the last error).

Search reads the vectors into memory per workspace and space on the first search, as int8 with one scale per vector (about 0.8 KB a photo, 0.4 KB a text chunk: 100,000 photos take about 80 MB, inside the server's 192 MiB soft memory limit), and drops the copy after ten minutes without a search. Each workspace and space loads on its own, so reading a large library never holds up another workspace's search.
