/**
 * @file lookup.ts
 * @description The current version of items an overlay holds: the synced store has the newest copy of an item it syncs, the drive store's listings of one it only lists.
 * Used by: the item overlays (tag and color pickers show the state after each change).
 */
import { useMemo } from 'react';
import type { Item } from '@/items/types';
import { useDriveStore } from '@/stores/driveStore';
import { useItemsStore } from '@/stores/itemsStore';

/** The given items as they are now; an item no store holds any more stays as it was. */
export function useLiveItems(items: readonly Item[]): Item[] {
  const byId = useItemsStore((s) => s.byId);
  const listings = useDriveStore((s) => s.listings);
  return useMemo(() => {
    const wanted = new Set(items.filter((item) => byId[item.id] === undefined).map((item) => item.id));
    const listed = new Map<string, Item>();
    if (wanted.size > 0) {
      for (const listing of Object.values(listings)) {
        for (const row of listing.rows) if (wanted.has(row.id)) listed.set(row.id, row);
        if (listed.size === wanted.size) break;
      }
    }
    return items.map((item) => byId[item.id] ?? listed.get(item.id) ?? item);
  }, [items, byId, listings]);
}
