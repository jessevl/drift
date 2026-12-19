# Unsplash (page covers)

Enabled by `DRIFT_UNSPLASH_ACCESS_KEY`. Without it both endpoints answer `400` ("Unsplash is not configured on this server") and `GET /api/config` does not list `"unsplash"` in `features`. Both need a signed-in user.

The server only proxies. It never writes to an item: the client stores the image bytes as an inline asset (`asset:<sha256>`, through the upload queue, so it works offline) and sets the page's `cover` to reference them.

## `GET /api/unsplash/search`

Query: `query` (required, at most 200 characters), `page` (1-100, default 1), `per_page` (1-30, default 12), `orientation` (`landscape` | `portrait` | `squarish`, default `landscape`). Other values fall back to the defaults. The response is Unsplash's `search/photos` JSON, forwarded with its status.

## `POST /api/unsplash/download`

Body `{"downloadUrl": "<a photo's links.download_location>"}`. The URL must start with `https://api.unsplash.com/photos/`, otherwise `400`. The server reports the download to Unsplash (their guidelines require it), then fetches the image address Unsplash returns, which must start with `https://images.unsplash.com/`. Response `200`: the image bytes, with the content type taken from the bytes. `400` when the image is over 10 MB or is not an image; `500` when Unsplash fails or returns an unexpected address.

## Cover shape

`items.cover` is JSON: `{"kind": "waves", "value": "<palette id>"}` (flat gradient covers from older data read as the nearest wave) or `{"kind": "image", "src": "asset:<sha256>", "attribution": "Photo by ..."}`. An image cover counts as a reference of the item's assets, like an image in a document (`item_assets` is derived on every save), so a member who can open the item can read the cover through `/api/blobs`.
