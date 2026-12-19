/**
 * @file find.ts
 * @description Find and replace in a grid view, as pure functions: the cells of the loaded rows whose shown text contains the query (ignoring case), in reading order; the next and previous match from the focused cell; and the cell changes that replace the query in one text field or in every text field, as one batch.
 * Used by: the find bar of the grid.
 */
import { cellText } from '@/items/bases/format';
import { cellOf } from '@/items/bases/evaluate';
import type { BaseRow, FieldDef } from '@/items/bases/types';
import type { CellChanges } from './clipboard';
import type { CellPos } from './selection';

/** The field types whose text a replace rewrites. */
export const REPLACEABLE = new Set(['text', 'longText', 'url', 'email', 'phone']);

/** Every cell whose shown text contains the query, row by row; `fieldId` limits the search to one column. */
export function findMatches(rows: BaseRow[], fields: FieldDef[], query: string, fieldId?: string): CellPos[] {
  const needle = query.trim().toLowerCase();
  if (needle === '') return [];
  const out: CellPos[] = [];
  rows.forEach((row, r) => {
    fields.forEach((field, c) => {
      if (fieldId && field.id !== fieldId) return;
      if (cellText(field, cellOf(row, field)).toLowerCase().includes(needle)) out.push({ row: r, col: c });
    });
  });
  return out;
}

/** The index of the match after (or before) the focused cell, wrapping around; -1 when there is none. */
export function stepMatch(matches: CellPos[], from: CellPos | null, direction: 1 | -1): number {
  if (matches.length === 0) return -1;
  if (!from) return direction > 0 ? 0 : matches.length - 1;
  const after = (m: CellPos) => m.row > from.row || (m.row === from.row && m.col > from.col);
  const before = (m: CellPos) => m.row < from.row || (m.row === from.row && m.col < from.col);
  if (direction > 0) {
    const i = matches.findIndex(after);
    return i === -1 ? 0 : i;
  }
  for (let i = matches.length - 1; i >= 0; i--) {
    const m = matches[i];
    if (m && before(m)) return i;
  }
  return matches.length - 1;
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Replaces the query (ignoring case) in the text cells of the matches given; other types are left. */
export function replaceIn(rows: BaseRow[], fields: FieldDef[], matches: CellPos[], query: string, replacement: string): CellChanges {
  const needle = query.trim();
  if (needle === '') return {};
  const pattern = new RegExp(escapeRegExp(needle), 'gi');
  const changes: CellChanges = {};
  for (const m of matches) {
    const row = rows[m.row];
    const field = fields[m.col];
    if (!row || !field || !REPLACEABLE.has(field.type) || field.readOnly) continue;
    const value = row.data[field.id];
    if (typeof value !== 'string') continue;
    const next = value.replace(pattern, () => replacement);
    if (next !== value) (changes[row.id] ??= {})[field.id] = next === '' ? null : next;
  }
  return changes;
}
