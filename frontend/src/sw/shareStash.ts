/**
 * @file shareStash.ts
 * @description Files that arrive through the share sheet: the worker keeps them in Cache Storage (a page cannot receive a POST body) and the app takes them out again once someone is signed in and can say which folder they go to. Name and modified time travel in headers.
 * Used by: the service worker (stash), the share target hook (take).
 */
import { SHARE_CACHE, SHARE_PATH } from './cacheNames';

const NAME_HEADER = 'X-Drift-Name';
const MODIFIED_HEADER = 'X-Drift-Modified';

/** Keeps the files; returns how many were kept. Files from an earlier share that was never taken are kept too. */
export async function stashSharedFiles(storage: CacheStorage, files: readonly File[]): Promise<number> {
  const cache = await storage.open(SHARE_CACHE);
  const existing = (await cache.keys()).length;
  let kept = 0;
  for (const [index, file] of files.entries()) {
    if (file.size === 0 && file.name === '') continue;
    const headers = new Headers({
      'Content-Type': file.type || 'application/octet-stream',
      [NAME_HEADER]: encodeURIComponent(file.name || 'shared file'),
      [MODIFIED_HEADER]: String(file.lastModified),
    });
    await cache.put(`${SHARE_PATH}/${existing + index}`, new Response(file, { headers }));
    kept++;
  }
  return kept;
}

/** Removes the waiting files from the stash and returns them. */
export async function takeSharedFiles(storage: CacheStorage): Promise<File[]> {
  if (!(await storage.has(SHARE_CACHE))) return [];
  const cache = await storage.open(SHARE_CACHE);
  const requests = await cache.keys();
  const files: File[] = [];
  for (const request of requests) {
    const response = await cache.match(request);
    if (!response) continue;
    const name = decodeURIComponent(response.headers.get(NAME_HEADER) ?? 'shared file');
    const modified = Number(response.headers.get(MODIFIED_HEADER));
    files.push(new File([await response.arrayBuffer()], name, { type: response.headers.get('Content-Type') ?? '', lastModified: Number.isFinite(modified) && modified > 0 ? modified : Date.now() }));
  }
  await storage.delete(SHARE_CACHE);
  return files;
}
