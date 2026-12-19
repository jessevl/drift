/**
 * @file useThumbUrl.ts
 * @description The URL of an item's thumbnail with its access token, or null while the token is on its way or the item has none. The path comes from the type registry's `thumbnail` slot; tokens are fetched in batches per page of rows.
 * Used by: tiles and cards, the Photos view.
 */
import { getTypeDef, type ThumbSize } from '@/items/registry';
import type { Item } from '@/items/types';
import { useSyncStore } from '@/stores/syncStore';
import { isFresh, useBlobToken, useThumbTokenStore } from '@/stores/thumbTokenStore';

/** The sha in a thumbnail path (`/api/blobs/<sha>?v=m`), or null. */
export function thumbShaOf(path: string | null): string | null {
  return path ? (/\/api\/blobs\/([0-9a-f]+)/.exec(path)?.[1] ?? null) : null;
}

export function useThumbUrl(item: Pick<Item, 'type' | 'thumbs'>, size: ThumbSize = 'm'): string | null {
  const path = getTypeDef(item.type).thumbnail(item, size);
  const sha = thumbShaOf(path);
  const token = useBlobToken(sha, true);

  // Offline no token can be fetched; the service worker serves a cached thumbnail by its hash alone, so ask without one.
  const offline = useSyncStore((s) => !s.isOnline);
  if (!path) return null;
  if (token) return `${path}&t=${encodeURIComponent(token)}`;
  return offline ? path : null;
}

/**
 * Loads the thumbnails of items the user is about to look at (the neighbours of the focused tile, which a Quick Look
 * opens on) into the browser's cache, so they appear without waiting.
 */
export function preloadThumbnails(items: readonly Pick<Item, 'type' | 'thumbs'>[], size: ThumbSize): void {
  const tokens = useThumbTokenStore.getState();
  for (const item of items) {
    const path = getTypeDef(item.type).thumbnail(item, size);
    const sha = thumbShaOf(path);
    if (!path || !sha) continue;
    const entry = tokens.tokens[sha];
    if (!isFresh(entry)) {
      tokens.request(sha); // the tile asks again once the token has arrived; nothing to load yet
      continue;
    }
    const image = new Image();
    image.decoding = 'async';
    image.src = `${path}&t=${encodeURIComponent(entry.token)}`;
  }
}
