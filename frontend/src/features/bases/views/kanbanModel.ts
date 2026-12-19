/**
 * @file kanbanModel.ts
 * @description The pure part of the kanban: which columns a field gives (options, a checkbox, members, date buckets), which column keys a card falls in (several for a multi-select or several members), the value a card gets when it moves from one column (or swimlane) to another, the board of swimlanes by columns with its cards (in the view's order, or by hand-moved positions), WIP limits, and the position key of a card dropped between two others.
 * Used by: the kanban view, its Layout settings and their tests.
 *
 * A card's manual position is a fractional key in `config.cardOrder`, written only for cards that were moved by hand,
 * so moving one card never rewrites the rows. A view with sorts keeps its sort order; manual positions apply to a
 * view without sorts. Swimlanes and columns use the same "axis" (a field and, for a date, a bucket), so a card moved
 * to another lane is written the same way as one moved to another column.
 */
import { cellOf, groupKeysOf } from '@/items/bases/evaluate';
import { cellText, optionsOf } from '@/items/bases/format';
import { orderBetweenNeighbours } from '@/items/bases/order';
import type { BaseDoc, BaseRow, CellValue, DateBucket, FieldDef, GroupSpec } from '@/items/bases/types';
import { groupLabel } from '../grid/layout';
import { addDays, addMonths, moveValueTo } from './calendarModel';

/** A field the board splits on, with the bucket of a date field. */
export interface Axis {
  field: FieldDef;
  bucket: DateBucket;
}

export interface KanbanColumn {
  /** The option id, `true` or `false`, a member id, a date bucket key, or '' for "No value". */
  key: string;
  label: string;
}

export interface KanbanLane {
  /** The group key, or '' for the one lane of a board without swimlanes. */
  key: string;
  label: string;
  /** The cards of each column of this lane, by column key. */
  cells: Map<string, BaseRow[]>;
  count: number;
}

export interface Board {
  columns: KanbanColumn[];
  lanes: KanbanLane[];
  /** Cards per column over every lane (a card in two lanes counts once per lane). */
  totals: Map<string, number>;
}

/** The field types that make kanban columns. */
const COLUMN_TYPES = new Set(['status', 'select', 'checkbox', 'multiSelect', 'member', 'date']);
/** The field types a card can be moved along (a column or a swimlane), so a drop writes the cell. */
const WRITABLE = COLUMN_TYPES;
/** Date buckets beyond this many columns show only the buckets that hold cards. */
const MAX_DATE_COLUMNS = 120;

export const isColumnField = (f: FieldDef): boolean => COLUMN_TYPES.has(f.type) && !f.readOnly;

const isMulti = (f: FieldDef): boolean => f.type === 'multiSelect' || (f.type === 'member' && f.config.multiple === true);

function idsOf(v: unknown): string[] {
  if (Array.isArray(v)) return v.filter((x): x is string => typeof x === 'string' && x !== '');
  return typeof v === 'string' && v !== '' ? [v] : [];
}

const specOf = (axis: Axis): GroupSpec => ({ field: axis.field.id, dir: 'asc', bucket: axis.bucket });

/** The column keys a card falls in: one, or one per option or member of a list cell; '' for "No value". */
export function keysOf(row: BaseRow, axis: Axis, doc: BaseDoc): string[] {
  const { field } = axis;
  const value = cellOf(row, field);
  switch (field.type) {
    case 'checkbox':
      return [value === true ? 'true' : 'false'];
    case 'status':
    case 'select':
    case 'multiSelect': {
      // An option that was deleted from the field falls into "No value", like an empty cell.
      const known = new Set(optionsOf(field).map((o) => o.id));
      const keys = idsOf(value).filter((id) => known.has(id));
      return keys.length > 0 ? (field.type === 'multiSelect' ? [...new Set(keys)] : keys.slice(0, 1)) : [''];
    }
    case 'member': {
      const keys = [...new Set(idsOf(value))];
      return keys.length > 0 ? (isMulti(field) ? keys : keys.slice(0, 1)) : [''];
    }
    case 'date':
      return groupKeysOf(row, specOf(axis), doc);
    default:
      return groupKeysOf(row, { field: field.id, dir: 'asc' }, doc);
  }
}

/** The first day of a date bucket key (`2026-11-09` for a week, `2026-11` for a month, `2026-Q4`, `2026`). */
export function bucketStart(key: string, bucket: DateBucket): string {
  if (bucket === 'month') return `${key}-01`;
  if (bucket === 'year') return `${key}-01-01`;
  if (bucket === 'quarter') {
    const q = Number(key.slice(6));
    return `${key.slice(0, 4)}-${String((q - 1) * 3 + 1).padStart(2, '0')}-01`;
  }
  return key;
}

function nextBucket(day: string, bucket: DateBucket): string {
  switch (bucket) {
    case 'week':
      return addDays(day, 7);
    case 'month':
      return addMonths(day, 1);
    case 'quarter':
      return addMonths(day, 3);
    case 'year':
      return addMonths(day, 12);
    default:
      return addDays(day, 1);
  }
}

/** The bucket key of a day. */
function keyOfDay(day: string, axis: Axis, doc: BaseDoc): string {
  const probe: BaseRow = { id: '', base: '', workspace: '', order: '', parentRow: '', data: { [axis.field.id]: day }, calc: {}, hlc: {}, seq: 0, created: '', updated: '', createdBy: '', updatedBy: '', deleted: '' };
  return keysOf(probe, axis, doc)[0] ?? '';
}

/**
 * The columns of an axis, "No value" first (checkbox: Unchecked, Checked). Options keep their order; members are every
 * person of the workspace (`members`) and anyone a card names, by name; date buckets run without gaps from the earliest
 * to the latest card (today's bucket included), so a card can be dropped on an empty week.
 */
export function columnsOf(axis: Axis, doc: BaseDoc, rows: BaseRow[], members: readonly string[], today: string): KanbanColumn[] {
  const { field } = axis;
  const none: KanbanColumn = { key: '', label: 'No value' };
  switch (field.type) {
    case 'checkbox':
      return [
        { key: 'false', label: 'Unchecked' },
        { key: 'true', label: 'Checked' },
      ];
    case 'status':
    case 'select':
    case 'multiSelect':
      return [none, ...optionsOf(field).map((o) => ({ key: o.id, label: o.name }))];
    case 'member': {
      const ids = new Set(members);
      for (const row of rows) for (const id of idsOf(cellOf(row, field))) ids.add(id);
      const people = [...ids].map((id) => ({ key: id, label: cellText(field, id) || id }));
      people.sort((a, b) => a.label.localeCompare(b.label) || (a.key < b.key ? -1 : 1));
      return [{ key: '', label: 'No one' }, ...people];
    }
    case 'date': {
      const present = new Set<string>();
      for (const row of rows) for (const key of keysOf(row, axis, doc)) if (key !== '') present.add(key);
      present.add(keyOfDay(today, axis, doc));
      const sorted = [...present].sort();
      const label = (key: string) => groupLabel(doc, specOf(axis), key);
      const first = sorted[0];
      const last = sorted[sorted.length - 1];
      const keys: string[] = [];
      if (first && last) {
        for (let day = bucketStart(first, axis.bucket); keys.length <= MAX_DATE_COLUMNS; day = nextBucket(day, axis.bucket)) {
          const key = keyOfDay(day, axis, doc);
          keys.push(key);
          if (key >= last) break;
        }
      }
      const run = keys.length > MAX_DATE_COLUMNS ? sorted : keys;
      return [{ key: '', label: 'No date' }, ...run.map((key) => ({ key, label: label(key) }))];
    }
    default:
      return [none];
  }
}

/** Whether moving a card along this axis can write its cell. */
export const canWrite = (axis: Axis): boolean => WRITABLE.has(axis.field.type) && !axis.field.readOnly;

/**
 * The cell a card gets when it moves from column `from` to column `to` of an axis, or `undefined` when nothing changes.
 * A list cell (multi-select, several members) swaps that one key and keeps the others; a date moves to the first day of
 * the bucket, keeping its time and length, and stays put when it is already in that bucket.
 */
export function valueForMove(axis: Axis, current: unknown, from: string, to: string): CellValue | undefined {
  const { field } = axis;
  if (from === to || !canWrite(axis)) return undefined;
  switch (field.type) {
    case 'checkbox':
      return to === 'true';
    case 'date':
      return to === '' ? null : (moveValueTo(current, bucketStart(to, axis.bucket)) as CellValue);
    default: {
      if (!isMulti(field)) return to === '' ? null : to;
      const kept = idsOf(current).filter((id) => id !== from && id !== to);
      const next = to === '' ? kept : [...kept, to];
      if (to === '' && from === '') return undefined;
      return next.length > 0 ? next : null;
    }
  }
}

/** The value a new card added to a column starts with (null leaves the cell empty). */
export function valueForNew(axis: Axis, key: string): CellValue {
  if (axis.field.type === 'checkbox') return key === 'true';
  if (key === '') return null;
  if (axis.field.type === 'date') return bucketStart(key, axis.bucket);
  return isMulti(axis.field) ? [key] : key;
}

/** The position of a card: its hand-moved key, or its row order. */
export const positionOf = (row: BaseRow, cardOrder: Record<string, string>): string => cardOrder[row.id] ?? row.order;

function laneOrder(doc: BaseDoc, group: GroupSpec, keys: string[]): string[] {
  const field = doc.fields[group.field];
  const options = field ? optionsOf(field).map((o) => o.id) : [];
  const sorted = [...keys].sort((a, b) => {
    if (a === '') return -1;
    if (b === '') return 1;
    if (options.length > 0) return options.indexOf(a) - options.indexOf(b);
    return a < b ? -1 : 1;
  });
  return group.dir === 'desc' ? sorted.reverse() : sorted;
}

interface BoardInput {
  doc: BaseDoc;
  axis: Axis;
  /** The first grouping of the view: its keys are the swimlanes. */
  lanes?: GroupSpec | undefined;
  rows: BaseRow[];
  cardOrder: Record<string, string>;
  byManualOrder: boolean;
  members: readonly string[];
  today: string;
}

/** The board: its columns, and per swimlane the cards of each column. Without a grouping there is one lane with key ''. */
export function buildBoard({ doc, axis, lanes, rows, cardOrder, byManualOrder, members, today }: BoardInput): Board {
  const columns = columnsOf(axis, doc, rows, members, today);
  const known = new Set(columns.map((c) => c.key));
  const byLane = new Map<string, KanbanLane>();
  const laneOf = (key: string): KanbanLane => {
    let lane = byLane.get(key);
    if (!lane) {
      lane = { key, label: lanes ? groupLabel(doc, lanes, key) : '', cells: new Map(columns.map((c) => [c.key, [] as BaseRow[]])), count: 0 };
      byLane.set(key, lane);
    }
    return lane;
  };
  if (!lanes) laneOf('');
  const totals = new Map(columns.map((c) => [c.key, 0]));
  for (const row of rows) {
    for (const laneKey of lanes ? groupKeysOf(row, lanes, doc) : ['']) {
      const lane = laneOf(laneKey);
      lane.count += 1;
      for (const key of keysOf(row, axis, doc)) {
        if (!known.has(key)) continue;
        lane.cells.get(key)?.push(row);
        totals.set(key, (totals.get(key) ?? 0) + 1);
      }
    }
  }
  if (byManualOrder) {
    const cmp = (a: BaseRow, b: BaseRow) => {
      const pa = positionOf(a, cardOrder);
      const pb = positionOf(b, cardOrder);
      return pa < pb ? -1 : pa > pb ? 1 : a.id < b.id ? -1 : 1;
    };
    for (const lane of byLane.values()) for (const list of lane.cells.values()) list.sort(cmp);
  }
  const order = lanes ? laneOrder(doc, lanes, [...byLane.keys()]) : [''];
  return { columns, lanes: order.flatMap((k) => byLane.get(k) ?? []), totals };
}

/** Whether a column holds more cards than its WIP limit (a warning, never a block). */
export const overLimit = (count: number, limit: number | undefined): boolean => typeof limit === 'number' && limit > 0 && count > limit;

/** The position key for a card dropped at `index` of a column's other cards (the dragged card removed). */
export function dropPosition(others: BaseRow[], index: number, cardOrder: Record<string, string>): string {
  const before = others[index - 1];
  const after = others[index];
  return orderBetweenNeighbours(before ? positionOf(before, cardOrder) : undefined, after ? positionOf(after, cardOrder) : undefined);
}
