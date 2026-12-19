/**
 * @file recentPlaces.ts
 * @description The recent places that still make sense: the folders in `used` first, then the ones only `opened`, each once, skipping what is gone (deleted, not on this device, no longer a folder) and the ids the caller already shows.
 * Used by: the create sheet and panel, the place picker, the title sheet.
 */
import { isContainerType } from '@/items/registry';
import type { Item } from '@/items/types';
import type { ItemsSnapshot } from './tree';

export function recentPlaces(snapshot: ItemsSnapshot, lists: { used: readonly string[]; opened: readonly string[] }, exclude: ReadonlySet<string> = new Set(), limit = 4): Item[] {
  const out: Item[] = [];
  const seen = new Set(exclude);
  for (const id of [...lists.used, ...lists.opened]) {
    if (out.length >= limit) break;
    if (seen.has(id)) continue;
    seen.add(id);
    const item = snapshot.byId[id];
    if (!item || item.deleted || !isContainerType(item.type)) continue;
    out.push(item);
  }
  return out;
}
