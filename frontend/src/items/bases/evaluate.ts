/**
 * @file evaluate.ts
 * @description Evaluates a view's filter, sorts and groups on rows held in memory: the client twin of the server's query compiler (backend/internal/bases/filter.go), used for bases that are fully on the device (up to 5,000 rows) so views work offline and respond at once.
 * Used by: the row selectors, the grid, the conditional colors, the footer aggregates.
 *
 * Operators and their meaning match the server: text compares ignoring case, a number filter on an empty cell never
 * matches except "is not" and "is empty", dates compare their first ten characters (`YYYY-MM-DD`), empty cells sort
 * first ascending and last descending, and ties break on the row order key (in the direction of the first sort).
 */
import { computedGroupKeys, computedSortKey, matchComputed } from './computedCells';
import { operatorsFor } from './filterOps';
import { hasResultType } from './resultTypes';
import type { Aggregate, BaseDoc, BaseRow, DateBucket, FieldDef, FilterNode, GroupSpec, SortSpec } from './types';

export interface EvalContext {
  doc: BaseDoc;
  /** The signed-in user's id, for "is me". */
  me: string;
  /** Today as `YYYY-MM-DD`, in the viewer's time zone, for relative date filters. */
  today: string;
}

const COMPUTED = new Set(['formula', 'lookup', 'rollup', 'autoNumber']);

/** The value a field holds in a row: stored cells, computed cells or the row's own columns. */
export function cellOf(row: BaseRow, field: FieldDef): unknown {
  switch (field.type) {
    case 'createdTime':
      return row.created;
    case 'lastEditedTime':
      return row.updated;
    case 'createdBy':
      return row.createdBy;
    case 'lastEditedBy':
      return row.updatedBy;
  }
  // A reverse relation lists the rows that link here: the server keeps it in calc.
  if (field.type === 'relation' && typeof field.config.reverseOf === 'string' && field.config.reverseOf !== '') return row.calc[field.id];
  return COMPUTED.has(field.type) ? row.calc[field.id] : row.data[field.id];
}

const isEmptyValue = (v: unknown): boolean => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

function listOf(v: unknown): string[] {
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string');
  return typeof v === 'string' ? [v] : [];
}

/** The date part of a date cell (a string, or the start of a `{start, end}` range). */
export function dateOf(v: unknown): string {
  if (typeof v === 'string') return v.slice(0, 10);
  if (typeof v === 'object' && v !== null && typeof (v as { start?: unknown }).start === 'string') return (v as { start: string }).start.slice(0, 10);
  return '';
}

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function weekStart(iso: string): string {
  const day = new Date(`${iso}T00:00:00Z`).getUTCDay(); // 0 is Sunday
  return addDays(iso, -((day + 6) % 7));
}

function monthStart(iso: string, offset: number): string {
  const d = new Date(`${iso.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + offset);
  return d.toISOString().slice(0, 10);
}

function yearStart(iso: string, offset: number): string {
  return `${Number(iso.slice(0, 4)) + offset}-01-01`;
}

/** The inclusive date range of a relative date operator, or null when the operator is not relative. */
function relativeRange(op: string, today: string, value: unknown): [string, string] | null {
  const monthEnd = (offset: number) => addDays(monthStart(today, offset + 1), -1);
  const yearEnd = (offset: number) => addDays(yearStart(today, offset + 1), -1);
  switch (op) {
    case 'today':
      return [today, today];
    case 'yesterday':
      return [addDays(today, -1), addDays(today, -1)];
    case 'tomorrow':
      return [addDays(today, 1), addDays(today, 1)];
    case 'thisWeek':
      return [weekStart(today), addDays(weekStart(today), 6)];
    case 'lastWeek':
      return [addDays(weekStart(today), -7), addDays(weekStart(today), -1)];
    case 'nextWeek':
      return [addDays(weekStart(today), 7), addDays(weekStart(today), 13)];
    case 'thisMonth':
      return [monthStart(today, 0), monthEnd(0)];
    case 'lastMonth':
      return [monthStart(today, -1), monthEnd(-1)];
    case 'nextMonth':
      return [monthStart(today, 1), monthEnd(1)];
    case 'thisYear':
      return [yearStart(today, 0), yearEnd(0)];
    case 'lastYear':
      return [yearStart(today, -1), yearEnd(-1)];
    case 'nextYear':
      return [yearStart(today, 1), yearEnd(1)];
    case 'pastDays':
      return [addDays(today, -Math.max(0, Number(value) || 0)), today];
    case 'nextDays':
      return [today, addDays(today, Math.max(0, Number(value) || 0))];
  }
  return null;
}

const NUMERIC = new Set(['number', 'rating', 'progress', 'autoNumber']);
const TEXTUAL = new Set(['text', 'longText', 'url', 'email', 'phone']);

function isList(field: FieldDef): boolean {
  return field.type === 'multiSelect' || field.type === 'relation' || field.type === 'item' || field.type === 'attachment' || (field.type === 'member' && field.config.multiple === true);
}

function matchLeaf(row: BaseRow, node: { field: string; op: string; value?: unknown }, ctx: EvalContext): boolean {
  const field = ctx.doc.fields[node.field];
  if (!field || field.deleted) return true; // a condition on a missing field does not hide rows
  const cell = cellOf(row, field);
  const { op, value } = node;
  // A computed field is matched like a field of its result type (computedCells.ts).
  let like = '';
  if (hasResultType(field)) {
    const m = matchComputed(ctx.doc, field, cell, op, value);
    if (m.kind === 'done') return m.result;
    like = m.kind;
  }

  if (field.type === 'checkbox' || like === 'checkbox') return op === 'checked' ? cell === true : cell !== true;

  if (field.type === 'date' || field.type === 'createdTime' || field.type === 'lastEditedTime' || like === 'date') {
    const d = dateOf(cell);
    if (op === 'isEmpty') return d === '';
    if (op === 'isNotEmpty') return d !== '';
    const range = relativeRange(op, ctx.today, value);
    if (range) return d >= range[0] && d <= range[1];
    if (op === 'between') {
      const [a, b] = Array.isArray(value) ? (value as string[]) : [];
      return d !== '' && d >= (a ?? '').slice(0, 10) && d <= (b ?? '').slice(0, 10);
    }
    const target = typeof value === 'string' ? value.slice(0, 10) : '';
    if (d === '') return false;
    switch (op) {
      case 'is':
        return d === target;
      case 'before':
        return d < target;
      case 'after':
        return d > target;
      case 'onOrBefore':
        return d <= target;
      case 'onOrAfter':
        return d >= target;
    }
    return true;
  }

  if (NUMERIC.has(field.type) || like === 'number') {
    const n = typeof cell === 'number' ? cell : null;
    if (op === 'isEmpty') return n === null;
    if (op === 'isNotEmpty') return n !== null;
    if (op === 'between') {
      const [a, b] = Array.isArray(value) ? (value as number[]) : [];
      return n !== null && a !== undefined && b !== undefined && n >= a && n <= b;
    }
    const target = Number(value);
    switch (op) {
      case '=':
      case 'eq':
        return n === target;
      case '!=':
      case 'neq':
        return n === null || n !== target;
      case '<':
      case 'lt':
        return n !== null && n < target;
      case '<=':
      case 'lte':
        return n !== null && n <= target;
      case '>':
      case 'gt':
        return n !== null && n > target;
      case '>=':
      case 'gte':
        return n !== null && n >= target;
    }
    return true;
  }

  if (field.type === 'attachment') {
    const files = Array.isArray(cell) ? (cell as { name?: string }[]) : [];
    if (op === 'isEmpty') return files.length === 0;
    if (op === 'isNotEmpty') return files.length > 0;
    if (op === 'nameContains') return files.some((f) => (f.name ?? '').toLowerCase().includes(String(value ?? '').toLowerCase()));
    return true;
  }

  if (isList(field)) {
    const items = listOf(cell);
    const wanted = listOf(value);
    switch (op) {
      case 'isEmpty':
        return items.length === 0;
      case 'isNotEmpty':
        return items.length > 0;
      case 'isMe':
        return items.includes(ctx.me);
      case 'contains':
        return items.includes(String(value));
      case 'hasAny':
        return wanted.length === 0 || wanted.some((w) => items.includes(w));
      case 'hasAll':
        return wanted.every((w) => items.includes(w));
      case 'hasNone':
        return !wanted.some((w) => items.includes(w));
    }
    return true;
  }

  if (TEXTUAL.has(field.type) || field.type === 'page' || like === 'text') {
    const s = typeof cell === 'string' ? cell : cell === undefined || cell === null ? '' : String(cell);
    const lower = s.toLowerCase();
    const target = String(value ?? '').toLowerCase();
    switch (op) {
      case 'isEmpty':
        return s === '';
      case 'isNotEmpty':
        return s !== '';
      case 'is':
        return lower === target;
      case 'isNot':
        return lower !== target;
      case 'contains':
        return lower.includes(target);
      case 'notContains':
        return !lower.includes(target);
      case 'startsWith':
        return lower.startsWith(target);
      case 'endsWith':
        return lower.endsWith(target);
    }
    return true;
  }

  // select, status, member (single), created by, last edited by
  const s = typeof cell === 'string' ? cell : '';
  switch (op) {
    case 'isEmpty':
      return s === '';
    case 'isNotEmpty':
      return s !== '';
    case 'isMe':
      return s === ctx.me;
    case 'is':
      return s === String(value);
    case 'isNot':
      return s !== String(value);
    case 'isAny':
      return listOf(value).includes(s);
    case 'isNone':
      return !listOf(value).includes(s);
  }
  return true;
}

/** Whether a row passes a filter tree. An empty group passes everything. */
export function matchesFilter(row: BaseRow, filter: FilterNode, ctx: EvalContext): boolean {
  if ('all' in filter) return filter.all.every((child) => matchesFilter(row, child, ctx));
  if ('any' in filter) return filter.any.length === 0 || filter.any.some((child) => matchesFilter(row, child, ctx));
  if (filter.field === '' && filter.op === '') return true;
  return matchLeaf(row, filter, ctx);
}

/**
 * The filter without conditions that are not finished: one whose operator needs a value that has not been typed yet
 * (a just-added "Task is ..." must not hide every row) and one on a field that no longer exists. Groups that end up
 * empty stay and match everything. Views and queries use this, the popover edits the full tree.
 */
export function activeFilter(node: FilterNode, doc: BaseDoc): FilterNode {
  if ('all' in node) return { all: node.all.map((c) => activeFilter(c, doc)).filter(isLive) };
  if ('any' in node) return { any: node.any.map((c) => activeFilter(c, doc)).filter(isLive) };
  const field = doc.fields[node.field];
  if (!field || field.deleted) return { all: [] };
  const def = operatorsFor(field, doc).find((o) => o.op === node.op);
  if (def && def.value !== 'none') {
    const v = node.value;
    const missing = v === undefined || v === null || v === '' || (Array.isArray(v) && (v.length === 0 || v.some((x) => x === undefined || x === '')));
    if (missing) return { all: [] };
  }
  return node;
}

function isLive(node: FilterNode): boolean {
  if ('all' in node) return node.all.length > 0;
  if ('any' in node) return node.any.length > 0;
  return true;
}

/** Whether the filter holds any condition (for the count badge). */
export function filterCount(filter: FilterNode): number {
  if ('all' in filter) return filter.all.reduce((n, c) => n + filterCount(c), 0);
  if ('any' in filter) return filter.any.reduce((n, c) => n + filterCount(c), 0);
  return filter.field ? 1 : 0;
}

/** The text a row is found by in the search box: its textual cells and option names, lower-cased. */
export function searchTextOf(row: BaseRow, doc: BaseDoc): string {
  const parts: string[] = [];
  for (const field of Object.values(doc.fields)) {
    if (field.deleted) continue;
    const cell = row.data[field.id];
    if (TEXTUAL.has(field.type) && typeof cell === 'string') parts.push(cell);
    else if (field.type === 'number' && typeof cell === 'number') parts.push(String(cell));
    else if (field.type === 'select' || field.type === 'status' || field.type === 'multiSelect') {
      const picked = listOf(cell);
      for (const option of field.config.options ?? []) if (picked.includes(option.id)) parts.push(option.name);
    }
  }
  return parts.join('\n').toLowerCase();
}

/** The sort key of a cell: option position for selects, case-folded text, numbers as they are, null for empty. */
function sortKeyOf(row: BaseRow, field: FieldDef, doc: BaseDoc): string | number | null {
  const cell = cellOf(row, field);
  if (isEmptyValue(cell)) return null;
  if (hasResultType(field)) {
    const key = computedSortKey(doc, field, cell);
    if (key !== undefined) return key;
  }
  if (field.type === 'select' || field.type === 'status') {
    const index = (field.config.options ?? []).findIndex((o) => o.id === cell);
    return index === -1 ? null : index;
  }
  if (field.type === 'multiSelect') {
    const first = listOf(cell)[0];
    const index = (field.config.options ?? []).findIndex((o) => o.id === first);
    return index === -1 ? null : index;
  }
  if (typeof cell === 'number') return cell;
  if (typeof cell === 'boolean') return cell ? 1 : 0;
  if (field.type === 'date') return dateOf(cell) + (typeof cell === 'string' ? cell.slice(10) : '');
  if (typeof cell === 'string') return TEXTUAL.has(field.type) ? cell.toLowerCase() : cell;
  return String(cell);
}

function compareKeys(a: string | number | null, b: string | number | null): number {
  if (a === b) return 0;
  if (a === null) return -1; // empty cells are the smallest
  if (b === null) return 1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a) < String(b) ? -1 : 1;
}

/** A comparator for the sorts, with ties broken on the row order key and id (in the direction of the first sort). */
export function rowComparator(sorts: SortSpec[], doc: BaseDoc): (a: BaseRow, b: BaseRow) => number {
  const keys = sorts.flatMap((s) => {
    const field = doc.fields[s.field];
    return field && !field.deleted ? [{ field, sign: s.dir === 'desc' ? -1 : 1 }] : [];
  });
  const tieSign = sorts[0]?.dir === 'desc' ? -1 : 1;
  return (a, b) => {
    for (const { field, sign } of keys) {
      const c = compareKeys(sortKeyOf(a, field, doc), sortKeyOf(b, field, doc));
      if (c !== 0) return c * sign;
    }
    if (a.order !== b.order) return (a.order < b.order ? -1 : 1) * tieSign;
    return (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) * tieSign;
  };
}

/** The group keys of a date for a bucket size. */
function bucketOf(date: string, bucket: DateBucket | undefined): string {
  if (date === '') return '';
  switch (bucket) {
    case 'week':
      return weekStart(date);
    case 'month':
      return date.slice(0, 7);
    case 'quarter':
      return `${date.slice(0, 4)}-Q${Math.floor((Number(date.slice(5, 7)) + 2) / 3)}`;
    case 'year':
      return date.slice(0, 4);
    default:
      return date;
  }
}

/** The group keys a row belongs to for one grouping: one per element of a list cell, and '' for an empty cell. */
export function groupKeysOf(row: BaseRow, group: GroupSpec, doc: BaseDoc): string[] {
  const field = doc.fields[group.field];
  if (!field) return [''];
  const cell = cellOf(row, field);
  const computed = hasResultType(field) ? computedGroupKeys(doc, field, cell) : undefined;
  if (computed) return computed;
  if (field.type === 'date' || field.type === 'createdTime' || field.type === 'lastEditedTime' || (hasResultType(field) && field.config.resultType === 'date')) return [bucketOf(dateOf(cell), group.bucket)];
  if (isList(field) && field.type !== 'attachment') {
    const items = listOf(cell);
    return items.length === 0 ? [''] : items;
  }
  if (field.type === 'checkbox') return [cell === true ? 'true' : 'false'];
  if (isEmptyValue(cell)) return [''];
  return [typeof cell === 'string' ? cell : String(cell)];
}

/** A footer aggregate over the cells of one field. Returns null when the aggregate does not apply. */
export function aggregateCells(rows: BaseRow[], field: FieldDef, agg: Aggregate): number | string | null {
  if (agg === 'none') return null;
  const cells = rows.map((row) => cellOf(row, field));
  const filled = cells.filter((c) => !isEmptyValue(c));
  // A computed field that does not hold numbers has no sum: lists and errors never count as 0.
  const notNumbers = hasResultType(field) && typeof field.config.resultType === 'string' && field.config.resultType !== 'number';
  const numbers = notNumbers ? [] : filled.filter((c): c is number => typeof c === 'number');
  const pct = (n: number) => (rows.length === 0 ? 0 : (100 * n) / rows.length);
  switch (agg) {
    case 'count':
      return rows.length;
    case 'countValues':
    case 'filled':
      return filled.length;
    case 'empty':
      return rows.length - filled.length;
    case 'countUnique':
      return new Set(filled.map((c) => JSON.stringify(c))).size;
    case 'percentEmpty':
      return pct(rows.length - filled.length);
    case 'percentFilled':
      return pct(filled.length);
    case 'checked':
      return pct(cells.filter((c) => c === true).length);
    case 'sum':
      return notNumbers ? null : numbers.reduce((a, b) => a + b, 0);
    case 'average':
      return numbers.length === 0 ? null : numbers.reduce((a, b) => a + b, 0) / numbers.length;
    case 'min':
      return numbers.length === 0 ? null : minOf(numbers);
    case 'max':
      return numbers.length === 0 ? null : maxOf(numbers);
    case 'range':
      return numbers.length === 0 ? null : maxOf(numbers) - minOf(numbers);
    case 'median': {
      if (numbers.length === 0) return null;
      const sorted = [...numbers].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 === 1 ? (sorted[mid] ?? null) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
    }
    case 'earliest':
    case 'latest': {
      const dates = filled.map((c) => dateOf(c)).filter((d) => d !== '').sort();
      return (agg === 'earliest' ? dates[0] : dates[dates.length - 1]) ?? null;
    }
  }
  return null;
}

// A loop, not Math.min(...values): spreading more than about 65k arguments throws a RangeError in Safari.
function minOf(values: readonly number[]): number {
  let m = Infinity;
  for (const v of values) if (v < m) m = v;
  return m;
}

function maxOf(values: readonly number[]): number {
  let m = -Infinity;
  for (const v of values) if (v > m) m = v;
  return m;
}
