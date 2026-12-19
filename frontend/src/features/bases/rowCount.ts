/**
 * @file rowCount.ts
 * @description The number of rows of a base as its item says it (`items.meta.rowCount`, kept by the server by deltas), and the label for it.
 * Used by: the base view, the landing, the preview.
 */
import { formatBytes } from '@/lib/format';
import type { Item } from '@/items/types';

/** Rows of a base according to its item; 0 when the item has not been synced with a count yet. */
export function baseRowCount(item: Pick<Item, 'meta'> | undefined): number {
  const meta = item?.meta;
  if (typeof meta === 'object' && meta !== null && 'rowCount' in meta) {
    const n = (meta as { rowCount: unknown }).rowCount;
    return typeof n === 'number' && Number.isFinite(n) ? n : 0;
  }
  return 0;
}

/** "1 row", "2,431 rows", "100k+ rows". */
export function rowCountLabel(count: number, capped = false): string {
  const shown = capped && count >= 100_000 ? '100k+' : count.toLocaleString();
  return `${shown} ${count === 1 ? 'row' : 'rows'}`;
}

/** The base's part of the stage status line: "10 records · 2.7 KB" (the line adds the sync state). */
export function baseStatusText(count: number, bytes: number, capped = false): string {
  const shown = capped && count >= 100_000 ? '100k+' : count.toLocaleString();
  return `${shown} ${count === 1 ? 'record' : 'records'} · ${formatBytes(bytes)}`;
}
