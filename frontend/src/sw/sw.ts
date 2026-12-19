/// <reference lib="webworker" />
/**
 * @file sw.ts
 * @description Drift's service worker. It precaches the app shell, keeps the hashed build files it was not given in advance (the office editor's engines) after their first use, serves blobs cache-first by hash (files marked "available offline" first, then what the user looked at), receives files from the share sheet, and never caches API JSON: documents and listings live in the app's own IndexedDB layer.
 *
 * The shell, static files and development cache are Frameer's service worker parts (`frameer/src/sw`, imported relatively: the
 * worker build has no `@frameer` alias); the blob cache, ranges and the share target are Drift's.
 *
 * Built by vite-plugin-pwa (injectManifest), which fills `self.__WB_MANIFEST` with the files of the build. Typechecked with
 * tsconfig.sw.json (the WebWorker library) and left out of the app's tsconfig.
 * Used by: the browser, registered by app/pwa/usePWA.ts.
 */
import { deleteStaleCaches, isSkipWaiting, manifestEntries, networkFirst, precacheShell, revisionOf, serveShell, serveStatic, SW_MATCH } from '../../frameer/src/sw';
import { blobCacheKey } from './blobKey';
import { ASSET_CACHE_PREFIX, BLOB_CACHE, OFFLINE_FILES_CACHE, RETIRED_CACHES, RUNTIME_MAX_BYTES, RUNTIME_MAX_ENTRIES, SHARE_PATH, SHELL_CACHE_PREFIX, SKIP_CACHE_HEADER } from './cacheNames';
import { respondToRange } from './rangeResponse';
import { stashSharedFiles } from './shareStash';

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST?: Array<string | { url: string; revision: string | null }> };

const entries = manifestEntries(self.__WB_MANIFEST);

const SHELL_CACHE = `${SHELL_CACHE_PREFIX}${revisionOf(entries)}`;
const ASSET_CACHE = `${ASSET_CACHE_PREFIX}${revisionOf(entries)}`;
const DEV_CACHE = 'drift-dev-modules';

self.addEventListener('install', (event) => {
  event.waitUntil(precacheShell(entries, { cache: SHELL_CACHE, prefix: SHELL_CACHE_PREFIX }));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      await deleteStaleCaches(
        [
          { prefix: SHELL_CACHE_PREFIX, current: SHELL_CACHE },
          { prefix: ASSET_CACHE_PREFIX, current: ASSET_CACHE },
        ],
        RETIRED_CACHES,
      );
      await self.clients.claim();
    })(),
  );
});

// The page asks for the waiting worker to take over (usePWA.applyUpdate).
self.addEventListener('message', (event) => {
  if (isSkipWaiting(event.data)) void self.skipWaiting();
});

/** Keeps the runtime bucket small: the oldest entries go first. */
async function trimRuntime(cache: Cache): Promise<void> {
  const keys = await cache.keys();
  for (const key of keys.slice(0, Math.max(0, keys.length - RUNTIME_MAX_ENTRIES))) await cache.delete(key);
}

async function serveBlob(event: FetchEvent, key: string): Promise<Response> {
  const { request } = event;
  const offline = await caches.open(OFFLINE_FILES_CACHE);
  const runtime = await caches.open(BLOB_CACHE);
  const hit = (await offline.match(key, SW_MATCH)) ?? (await runtime.match(key, SW_MATCH));
  if (hit) return respondToRange(hit, request.headers.get('Range'));

  const response = await fetch(request);
  const size = Number(response.headers.get('Content-Length') ?? 0);
  if (response.status === 200 && !request.headers.has(SKIP_CACHE_HEADER) && !request.headers.has('Range') && size <= RUNTIME_MAX_BYTES) {
    const copy = response.clone();
    event.waitUntil(runtime.put(key, copy).then(() => trimRuntime(runtime)));
  }
  return response;
}

async function receiveShare(request: Request): Promise<Response> {
  try {
    const form = await request.formData();
    const files = form.getAll('files').filter((value): value is File => value instanceof File);
    await stashSharedFiles(caches, files);
  } catch (error) {
    console.warn('[sw] could not read the shared files', error);
  }
  return Response.redirect(new URL('/?share=1', self.location.origin).href, 303);
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.method === 'POST' && url.pathname === SHARE_PATH) {
    event.respondWith(receiveShare(request));
    return;
  }
  if (request.method !== 'GET') return;

  const key = blobCacheKey(url);
  if (key) {
    event.respondWith(serveBlob(event, key));
    return;
  }
  // The API (JSON) and the PocketBase admin go to the network; the app keeps its own data in IndexedDB.
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/_/')) return;
  // Public links and file requests are a separate page that never needs the app shell: always the network.
  if (url.pathname.startsWith('/s/') || url.pathname.startsWith('/r/')) return;
  // Development: nothing is precached and modules arrive on demand, so what was loaded is kept and used when the network is gone.
  if (entries.length === 0) {
    event.respondWith(networkFirst(event, request, DEV_CACHE));
    return;
  }

  if (request.mode === 'navigate') event.respondWith(serveShell(request, SHELL_CACHE));
  else event.respondWith(serveStatic(event, request, { shell: SHELL_CACHE, assets: ASSET_CACHE }));
});
