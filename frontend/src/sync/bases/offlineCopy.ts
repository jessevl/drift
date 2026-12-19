/**
 * @file offlineCopy.ts
 * @description "Make available offline" for bases: a base of up to 50,000 rows is copied to the device in full (so every view works without a connection); a larger one keeps only the pages that were opened, and the person is told so.
 * Used by: the item commands (`toggleOffline`).
 */
import { toastInfo, toastWarning } from '@frameer/components';
import type { Item } from '@/items/types';
import { pullChanges } from './baseRows';

/** The most rows "available offline" keeps on a device for one base. */
export const OFFLINE_ROW_CAP = 50_000;

function rowCountOf(item: Pick<Item, 'meta'>): number {
  const meta = item.meta;
  const n = typeof meta === 'object' && meta !== null && 'rowCount' in meta ? (meta as { rowCount: unknown }).rowCount : 0;
  return typeof n === 'number' && Number.isFinite(n) ? n : 0;
}

/** Brings the bases among `items` onto the device. Returns the ones that were too large to copy in full. */
export async function keepBasesOffline(items: readonly Item[]): Promise<Item[]> {
  const tooLarge: Item[] = [];
  for (const item of items) {
    if (item.type !== 'base') continue;
    const name = item.name.replace(/\.dbase$/i, '');
    if (rowCountOf(item) > OFFLINE_ROW_CAP) {
      tooLarge.push(item);
      toastWarning(`${name} has ${rowCountOf(item).toLocaleString()} rows. Only the rows you open are kept offline; a base over ${OFFLINE_ROW_CAP.toLocaleString()} rows is not copied in full.`);
      continue;
    }
    try {
      await pullChanges(item.id, item.workspace, { markComplete: true });
    } catch {
      toastInfo(`${name} will be copied when you are back online.`);
    }
  }
  return tooLarge;
}
