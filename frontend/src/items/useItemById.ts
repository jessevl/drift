/**
 * @file useItemById.ts
 * @description Finds an item by id: the synced store first, then the drive's cached listings (files are listed, not synced; a row of the compact shape the drive pane lists, which has no thumbnails or meta, is completed from the item fetched in full), then the folders visited and the items fetched for earlier readers. An item none of those hold is fetched once (`unsyncedItems`), so a file outside the synced set shows up in every reader that uses this hook.
 * Used by: the side panel (the subject item), the file preview and viewer, the item route, the search previews, the activity thumbnails.
 */
import { useEffect, useMemo } from 'react';
import type { Item } from '@/items/types';
import { fetchUnsynced } from '@/items/unsyncedItems';
import { useDriveStore } from '@/stores/driveStore';
import { useItemsStore } from '@/stores/itemsStore';
import { listedItem } from '@/stores/selectors/listedItem';
import { useVisitedFoldersStore } from '@/stores/visitedFoldersStore';

/** `fetchDelayMs` holds the request back for a moment, so arrowing through search results does not fire one per row. */
export function useItemById(id: string | null | undefined, fetchDelayMs = 0): Item | undefined {
  const synced = useItemsStore((s) => (id ? s.byId[id] : undefined));
  const listings = useDriveStore((s) => s.listings);
  const visited = useVisitedFoldersStore((s) => (id ? s.byId[id] : undefined));
  const listed = useMemo(() => (synced || !id ? undefined : listedItem(listings, id, visited)), [synced, id, listings, visited]);
  const found = synced ?? listed?.item;
  // Only a compact row (the drive pane's) is held: it has no thumbnails or meta, so the full item is fetched too.
  const missing = id !== null && id !== undefined && !synced && listed?.complete !== true;
  useEffect(() => {
    if (!missing || !id) return;
    const timer = setTimeout(() => fetchUnsynced([id]), fetchDelayMs);
    return () => clearTimeout(timer);
  }, [missing, id, fetchDelayMs]);
  return found;
}
