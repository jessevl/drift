/**
 * @file localRows.ts
 * @description The rows of a smart folder worked out on the device, for an embed that cannot reach the server: the ids `evaluateLocal` finds become the same `SmartRow`s the server sends, ordered by the folder's own sort. A rule that needs data the device does not hold gives `null`, and the caller falls back to the server's last answer.
 * Used by: SmartEmbed (offline).
 */
import { getCurrentUserId } from '@/api';
import type { SmartRow } from '@/api/smartApi';
import type { Item } from '@/items/types';
import type { SmartDoc } from '@/items/smartDoc';
import { evaluateLocal } from './localEval';
import { countsLocally, localDataOf } from './useLocalSmartCounts';

export interface LocalRows {
  rows: SmartRow[];
  total: number;
}

/** The sort value of a row; empty sorts last in either direction. */
function keyOf(row: SmartRow, sortBy: SmartDoc['display']['sortBy']): string {
  if (sortBy === 'created') return row.item.created;
  if (sortBy === 'name') return row.item.name.toLowerCase();
  return row.item.updated;
}

/** Evaluates the folder against what the device holds; `null` when the rules need the server. */
export function localRowsOf(
  doc: SmartDoc,
  stores: { byId: Readonly<Record<string, Item>>; states: Parameters<typeof localDataOf>[1] },
  now: Date = new Date(),
): LocalRows | null {
  if (!countsLocally(doc)) return null;
  const data = localDataOf(stores.byId, stores.states);
  const result = evaluateLocal(doc, data, { user: getCurrentUserId() ?? '', now, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
  if (result.serverOnly) return null;
  const rows: SmartRow[] = [];
  for (const id of result.ids) {
    const item = stores.byId[id];
    if (item) rows.push({ kind: 'item', item, why: '' });
  }
  const { sortBy, sortDir } = doc.display;
  const sign = sortDir === 'desc' ? -1 : 1;
  rows.sort((a, b) => {
    const ka = keyOf(a, sortBy);
    const kb = keyOf(b, sortBy);
    if (ka === '' && kb !== '') return 1;
    if (kb === '' && ka !== '') return -1;
    return ka < kb ? -sign : ka > kb ? sign : 0;
  });
  return { rows, total: rows.length };
}
