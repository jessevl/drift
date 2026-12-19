/**
 * @file cacheNames.ts
 * @description The Cache Storage buckets and the few constants the service worker and the app share. The offline bucket is written by the app (a file or folder marked "available offline") and read by the worker; the worker writes the runtime, asset and share buckets.
 * Used by: the service worker, the offline files manager, the share target hook, Settings → Storage.
 */

/** Blobs of files marked "available offline". Written by the app, served by the worker when the network is gone. */
export const OFFLINE_FILES_CACHE = 'drift-offline-files';

/** Blobs the user simply looked at (thumbnails, previews): cache-first by hash, capped. */
export const BLOB_CACHE = 'drift-blobs-2';

/** Runtime buckets of older workers, deleted when a new worker activates. `drift-blobs` could hold a video's scrub strip under the video's own key. */
export const RETIRED_CACHES: readonly string[] = ['drift-blobs'];

/** Files that arrived through the share sheet and wait for the app to ask where they go. */
export const SHARE_CACHE = 'drift-share-target';

/** The precached app shell is `drift-shell-<revision>`; older ones are deleted when a new worker activates. */
export const SHELL_CACHE_PREFIX = 'drift-shell-';

/**
 * Hashed build files that are not precached (the in-browser office editor's chunks and WebAssembly engines, extra font
 * subsets), kept after their first use so the editor opens again without the network: `drift-assets-<revision>`, one
 * per build like the shell, deleted with it. A new build fetches them again on first use, from the browser's HTTP cache
 * when the file did not change.
 */
export const ASSET_CACHE_PREFIX = 'drift-assets-';

/** Set by the app on its own offline downloads, so the worker does not store a second copy in the runtime bucket. */
export const SKIP_CACHE_HEADER = 'X-Drift-Skip-Cache';

/** `POST` target of the manifest's share_target. */
export const SHARE_PATH = '/share-target';

/** The runtime bucket keeps at most this many entries, and no single response above this size. */
export const RUNTIME_MAX_ENTRIES = 300;
export const RUNTIME_MAX_BYTES = 25 * 1024 * 1024;
