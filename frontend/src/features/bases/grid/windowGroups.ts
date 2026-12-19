/**
 * @file windowGroups.ts
 * @description The lines of a grouped grid over a base read in windows (over 5,000 rows): the server orders the window by the group keys and counts every leaf group, so the grid lays out every group header and row line of the whole view from the counts and reads the rows of a line by its offset in the window's order. A list field (a multi-select, a relation, a list formula) puts a row under each of its elements: the server orders and counts (group, row) pairs, so the window holds the row once per group and an offset is still one line. Also which groupings the server can order (not attachments) and how its group keys read as the device's keys.
 * Used by: the base view (the window request), the grid (its lines and jumps) and the server aggregates of group headers.
 */
import type { WindowGroup, WindowGroupBy } from '@/api/baseRowsApi';
import { resultTypeOf } from '@/items/bases/resultTypes';
import type { BaseDoc, FieldDef, ViewDef } from '@/items/bases/types';
import { groupLabel } from './layout';

/** A line of a grouped window: a group header, or the row at an offset of the window's order. */
export type WindowLine = { kind: 'group'; id: string; label: string; count: number; depth: number; collapsed: boolean; rowStart: number } | { kind: 'row'; offset: number };

export interface WindowLayout {
  /** The lines of the whole view. */
  total: number;
  lineAt: (line: number) => WindowLine | null;
  /** The line of the row at an offset of the order; undefined when its group is collapsed. */
  lineOfRow: (offset: number) => number | undefined;
}

export function isListField(doc: BaseDoc, field: FieldDef): boolean {
  if (field.type === 'multiSelect' || field.type === 'relation' || field.type === 'item' || field.type === 'attachment') return true;
  if (field.type === 'member' && field.config.multiple === true) return true;
  return resultTypeOf(doc, field) === 'list';
}

/** The groups the server orders a grid's window by, or undefined when it is not grouped or groups by attachments (which the device does not group by element). */
export function windowGroupBy(doc: BaseDoc | null | undefined, view: ViewDef | undefined): WindowGroupBy[] | undefined {
  if (!doc || !view || view.type !== 'grid' || view.groups.length === 0) return undefined;
  const out: WindowGroupBy[] = [];
  for (const g of view.groups) {
    const field = doc.fields[g.field];
    if (!field || field.deleted || field.type === 'attachment') return undefined;
    out.push({ field: g.field, ...(g.bucket ? { bucket: g.bucket } : {}), dir: g.dir });
  }
  return out;
}

/** A group key from the server as the device writes it: '' for no value, 'true' or 'false' for a checkbox, numbers as text. */
export function deviceKey(doc: BaseDoc, fieldId: string, key: string | number | null | undefined): string {
  const field = doc.fields[fieldId];
  if (field?.type === 'checkbox') return key === 1 || key === '1' ? 'true' : 'false';
  if (key === null || key === undefined || key === '') return '';
  if (field && resultTypeOf(doc, field) === 'boolean' && (key === 1 || key === 0)) return key === 1 ? 'true' : 'false';
  return String(key);
}

type Segment = { line: number; header: Extract<WindowLine, { kind: 'group' }> } | { line: number; rows: number; offset: number };

/** The lines of a grouped window from its leaf groups (in the window's order), honoring collapsed groups. Group ids are the path of keys, as in `layout.ts`. */
export function buildWindowLayout(doc: BaseDoc, view: ViewDef, groups: readonly WindowGroup[], collapsed: ReadonlySet<string>): WindowLayout {
  const specs = view.groups;
  const paths = groups.map((g) => specs.map((s, d) => deviceKey(doc, s.field, g.key[d])));
  const idAt = (path: string[], depth: number) => path.slice(0, depth + 1).reduce((id, k) => `${id}/${k}`, '');
  const counts = new Map<string, number>();
  groups.forEach((g, i) => {
    for (let d = 0; d < specs.length; d++) {
      const id = idAt(paths[i] ?? [], d);
      counts.set(id, (counts.get(id) ?? 0) + g.count);
    }
  });

  const segments: Segment[] = [];
  let line = 0;
  let offset = 0;
  let previous: string[] | null = null;
  groups.forEach((g, i) => {
    const path = paths[i] ?? [];
    let hidden = false;
    for (let d = 0; d < specs.length; d++) {
      const id = idAt(path, d);
      const isNew = previous === null || idAt(previous, d) !== id;
      const spec = specs[d];
      if (isNew && spec && !hidden) {
        const isCollapsed = collapsed.has(id);
        segments.push({ line, header: { kind: 'group', id, label: groupLabel(doc, spec, path[d] ?? ''), count: counts.get(id) ?? 0, depth: d, collapsed: isCollapsed, rowStart: offset } });
        line += 1;
      }
      if (collapsed.has(id)) hidden = true;
    }
    if (!hidden && g.count > 0) {
      segments.push({ line, rows: g.count, offset });
      line += g.count;
    }
    offset += g.count;
    previous = path;
  });
  const rowSegments = segments.filter((s): s is Extract<Segment, { rows: number }> => 'rows' in s);

  const segmentAt = (n: number): Segment | undefined => {
    let lo = 0;
    let hi = segments.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((segments[mid]?.line ?? 0) <= n) lo = mid;
      else hi = mid - 1;
    }
    return segments[lo];
  };
  return {
    total: line,
    lineAt: (n) => {
      if (n < 0 || n >= line) return null;
      const seg = segmentAt(n);
      if (!seg) return null;
      return 'header' in seg ? seg.header : { kind: 'row', offset: seg.offset + (n - seg.line) };
    },
    lineOfRow: (o) => {
      let lo = 0;
      let hi = rowSegments.length - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const seg = rowSegments[mid];
        if (!seg) return undefined;
        if (o < seg.offset) hi = mid - 1;
        else if (o >= seg.offset + seg.rows) lo = mid + 1;
        else return seg.line + (o - seg.offset);
      }
      return undefined;
    },
  };
}

/** The first and last row offsets among visible lines (headers skipped); undefined when no row line is visible. */
export function visibleRowSpan(layout: WindowLayout, lines: readonly number[]): { first: number; last: number } | undefined {
  let first: number | undefined;
  let last: number | undefined;
  for (const n of lines) {
    const l = layout.lineAt(n);
    if (l?.kind !== 'row') continue;
    first = first === undefined ? l.offset : Math.min(first, l.offset);
    last = last === undefined ? l.offset : Math.max(last, l.offset);
  }
  return first === undefined || last === undefined ? undefined : { first, last };
}
