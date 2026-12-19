/**
 * @file grouping.ts
 * @description Groups the loaded result rows under headers by the document's `groupBy` (kind, folder, day), keeping the server's order inside each group and the order in which groups first appear. Project grouping waits for projects.
 * Used by: the results list.
 */
import type { SmartRow } from '@/api/smartApi';
import { glyphKindOf, kindLabel } from '@/items/glyphKinds';
import type { Item } from '@/items/types';
import type { SmartGroupBy } from '@/items/smartDoc';

export type ResultEntry = { type: 'head'; key: string; label: string; folderId?: string } | { type: 'row'; key: string; row: SmartRow };

export interface GroupingContext {
  /** Items by id, to name the folder a row is in. */
  byId: Readonly<Record<string, Pick<Item, 'id' | 'name' | 'parent'> | undefined>>;
}

export function rowKey(row: SmartRow): string {
  return `i:${row.item.id}`;
}

function kindOf(row: SmartRow): string {
  return kindLabel(glyphKindOf(row.item));
}

/** The day an item is about: its change date (UTC date of the stored time). */
function dayOf(row: SmartRow): string {
  return row.item.updated.slice(0, 10);
}

function folderOf(row: SmartRow, ctx: GroupingContext): { id: string; label: string } {
  const { parent } = row.item;
  if (parent === undefined) return { id: '', label: 'Elsewhere' };
  if (parent === '') return { id: '', label: 'Drive' };
  const folder = ctx.byId[parent];
  return { id: parent, label: folder?.name ?? 'Elsewhere' };
}

/** The headers and rows to draw. `none` has no headers. */
export function groupRows(rows: readonly SmartRow[], groupBy: SmartGroupBy, ctx: GroupingContext): ResultEntry[] {
  // `due` groups records by a date field of their bases; items have no due date, so it groups nothing.
  if (groupBy === 'none' || groupBy === 'due') return rows.map((row) => ({ type: 'row', key: rowKey(row), row }));
  const order: string[] = [];
  const groups = new Map<string, { label: string; folderId?: string; rows: SmartRow[] }>();
  for (const row of rows) {
    let key: string;
    let label: string;
    let folderId: string | undefined;
    switch (groupBy) {
      case 'kind':
        key = label = kindOf(row);
        break;
      case 'folder': {
        const folder = folderOf(row, ctx);
        key = folder.id || folder.label;
        label = folder.label;
        folderId = folder.id;
        break;
      }
      case 'day':
        key = dayOf(row) || 'none';
        label = key === 'none' ? 'No date' : key;
        break;
    }
    let group = groups.get(key);
    if (!group) {
      group = folderId === undefined ? { label, rows: [] } : { label, folderId, rows: [] };
      groups.set(key, group);
      order.push(key);
    }
    group.rows.push(row);
  }
  const out: ResultEntry[] = [];
  for (const key of order) {
    const group = groups.get(key);
    if (!group) continue;
    out.push(group.folderId === undefined ? { type: 'head', key: `h:${key}`, label: group.label } : { type: 'head', key: `h:${key}`, label: group.label, folderId: group.folderId });
    for (const row of group.rows) out.push({ type: 'row', key: rowKey(row), row });
  }
  return out;
}
