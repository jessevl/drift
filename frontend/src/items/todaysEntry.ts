/**
 * @file todaysEntry.ts
 * @description The journal page of a day when this device already holds it, so "Open today" can link straight to it instead of going through `/pages/today` (which finds or makes the page first and adds a hop before the page shows).
 * Used by: Home's Journal pill, the Pages home's Today card.
 */
import type { Item } from '@/items/types';
import { useItemsStore } from '@/stores/itemsStore';

/** The page named for the day (`YYYY-MM-DD.dpage`) in the Journal folder, or undefined when it is not on this device (yet). */
export function useTodaysEntry(todayISO: string): Item | undefined {
  return useItemsStore((state) => {
    const folder = Object.values(state.byId).find((item) => item.system === 'journal' && !item.deleted);
    if (!folder) return undefined;
    const name = `${todayISO}.dpage`;
    return Object.values(state.byId).find((item) => item.parent === folder.id && !item.deleted && item.name === name);
  });
}
