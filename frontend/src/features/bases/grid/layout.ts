/**
 * @file layout.ts
 * @description Flattens a view's rows into the lines the grid draws: group headers (with counts) and rows, honoring collapsed groups. Groups nest up to three levels; a row with a list cell appears under each of its elements.
 * Used by: the grid.
 */
import { groupKeysOf } from '@/items/bases/evaluate';
import { cellText, optionsOf } from '@/items/bases/format';
import type { BaseDoc, BaseRow, FieldDef, GroupSpec } from '@/items/bases/types';

export type GridLine =
  | { kind: 'row'; row: BaseRow; index: number }
  | { kind: 'group'; id: string; label: string; count: number; depth: number; collapsed: boolean; rows: BaseRow[] };

const NARROW_TYPES = new Set(['number', 'rating', 'progress', 'autoNumber', 'duration', 'percent', 'currency']);
const DATE_TYPES = new Set(['date', 'createdTime', 'lastEditedTime']);
const OPTION_TYPES = new Set(['select', 'status', 'multiSelect']);

/**
 * The width a column starts at when the view has not set one: wide enough for what the type holds and no wider, so
 * four or five columns fit the stage with a side panel open. The first column (the row title) gets the most.
 */
export function defaultColumnWidth(field: FieldDef, first: boolean): number {
  if (first) return 192;
  if (DATE_TYPES.has(field.type)) return 112;
  if (OPTION_TYPES.has(field.type)) return 132;
  if (NARROW_TYPES.has(field.type)) return 120;
  if (field.type === 'checkbox') return 96;
  return 168;
}

/** The label of a group key: an option's name, a formatted date bucket, "Empty" for no value. */
export function groupLabel(doc: BaseDoc, group: GroupSpec, key: string): string {
  const field = doc.fields[group.field];
  if (!field) return key;
  if (key === '') return 'Empty';
  if (field.type === 'select' || field.type === 'status' || field.type === 'multiSelect') return optionsOf(field).find((o) => o.id === key)?.name ?? 'Unknown';
  if (field.type === 'checkbox') return key === 'true' ? 'Checked' : 'Unchecked';
  // People and linked rows group under their names, not their ids.
  if (['member', 'createdBy', 'lastEditedBy', 'relation', 'item', 'page'].includes(field.type)) return cellText(field, key);
  if (field.type === 'date' && (group.bucket === undefined || group.bucket === 'day')) return cellText(field, key);
  if (field.type === 'date' || field.type === 'createdTime' || field.type === 'lastEditedTime') {
    const when = (iso: string, options: Intl.DateTimeFormatOptions) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { ...options, timeZone: 'UTC' });
    if (group.bucket === 'month' && /^\d{4}-\d{2}$/.test(key)) return when(`${key}-01`, { month: 'long', year: 'numeric' });
    if (group.bucket === 'week' && /^\d{4}-\d{2}-\d{2}$/.test(key)) return `Week of ${when(key, { month: 'short', day: 'numeric', year: 'numeric' })}`;
    if (group.bucket === 'quarter' && /^\d{4}-Q\d$/.test(key)) return `${key.slice(5)} ${key.slice(0, 4)}`;
  }
  return key;
}

function keyOrder(doc: BaseDoc, group: GroupSpec, keys: string[]): string[] {
  const field = doc.fields[group.field];
  const options = field ? optionsOf(field).map((o) => o.id) : [];
  const sorted = [...keys].sort((a, b) => {
    if (a === b) return 0;
    if (a === '') return -1;
    if (b === '') return 1;
    if (options.length > 0) return options.indexOf(a) - options.indexOf(b);
    return a < b ? -1 : 1;
  });
  return group.dir === 'desc' ? sorted.reverse() : sorted;
}

/** Builds the lines. `collapsed` holds group ids (the path of keys joined). */
export function buildLayout(rows: BaseRow[], doc: BaseDoc, groups: GroupSpec[], collapsed: ReadonlySet<string>): GridLine[] {
  const lines: GridLine[] = [];
  let index = 0;
  const walk = (subset: BaseRow[], level: number, prefix: string) => {
    const group = groups[level];
    if (!group) {
      for (const row of subset) lines.push({ kind: 'row', row, index: index++ });
      return;
    }
    const buckets = new Map<string, BaseRow[]>();
    for (const row of subset) {
      for (const key of groupKeysOf(row, group, doc)) {
        const list = buckets.get(key);
        if (list) list.push(row);
        else buckets.set(key, [row]);
      }
    }
    for (const key of keyOrder(doc, group, [...buckets.keys()])) {
      const members = buckets.get(key) ?? [];
      const id = `${prefix}/${key}`;
      const isCollapsed = collapsed.has(id);
      lines.push({ kind: 'group', id, label: groupLabel(doc, group, key), count: members.length, depth: level, collapsed: isCollapsed, rows: members });
      if (!isCollapsed) walk(members, level + 1, id);
    }
  };
  walk(rows, 0, '');
  return lines;
}
