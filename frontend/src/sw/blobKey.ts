/**
 * @file blobKey.ts
 * @description The cache key of a blob request: `/api/blobs/<sha>` plus the size variant. Access tokens (`t`), file names and the download flag are left out, so one hash is one entry however it was asked for, which is what makes the blob URLs immutable and cache-first.
 * Used by: the service worker, the offline files manager.
 */

const BLOB_PATH = /^\/api\/blobs\/([0-9a-f]{64})$/;
/** Everything the server serves under `?v=`: an unknown value is the original, but a known one must never share its key (a video's scrub strip once did, and the player was then given the strip's WebP for the video). */
const VARIANTS = new Set(['s', 'm', 'l', 'strip']);

/** The sha in a blob URL, or null when the URL is not a blob request. */
export function blobShaOf(url: URL): string | null {
  return BLOB_PATH.exec(url.pathname)?.[1] ?? null;
}

/** The cache key (an absolute URL on the same origin) for a blob request, or null when the URL is not a blob request. */
export function blobCacheKey(url: URL): string | null {
  const sha = blobShaOf(url);
  if (!sha) return null;
  const variant = url.searchParams.get('v');
  const suffix = variant && VARIANTS.has(variant) ? `?v=${variant}` : '';
  return `${url.origin}/api/blobs/${sha}${suffix}`;
}
