/**
 * @file types.ts
 * @description The model of a base (`.dbase`) as the client sees it: the schema-and-views document (`items.doc`), the rows (`base_rows`), cells and the filter tree.
 * Used by: the base stores, the row sync, the filter and sort evaluator, and the bases feature.
 *
 * The document holds only the schema and the views, keyed by stable ids so a field edit or a view edit is one key. Rows
 * are separate records and never part of the document. The reader below keeps what it does not know, so a newer
 * client's settings survive an edit by an older one. Mirrors backend/internal/bases/doc.go.
 */
import { browserTimeZone } from '@/lib/timeZone';

/** The types of a field (docs/product.md, Bases). */
export type FieldType =
  | 'text'
  | 'longText'
  | 'number'
  | 'checkbox'
  | 'select'
  | 'multiSelect'
  | 'status'
  | 'date'
  | 'rating'
  | 'progress'
  | 'url'
  | 'email'
  | 'phone'
  | 'member'
  | 'attachment'
  | 'relation'
  | 'lookup'
  | 'rollup'
  | 'formula'
  | 'autoNumber'
  | 'createdTime'
  | 'lastEditedTime'
  | 'createdBy'
  | 'lastEditedBy'
  | 'page'
  | 'item';

export interface SelectOption {
  id: string;
  name: string;
  /** A hue name (Frameer's lib/hues.ts), never a hex value; older values read through `toHue`. */
  color?: string;
  /** A status option's group: todo, doing or done. */
  group?: 'todo' | 'doing' | 'done';
}

/** The configuration of a field; each type reads the keys it knows. */
export interface FieldConfig {
  options?: SelectOption[];
  /** Number: how it is shown. */
  format?: 'number' | 'currency' | 'percent';
  currency?: string;
  decimals?: number;
  /** Number: false writes no thousands separator; otherwise the viewer's locale groups digits. */
  grouping?: boolean;
  /** Rating: the number of stars (up to 10). */
  max?: number;
  /** Rating: the symbol drawn (a star unless set). */
  icon?: 'star' | 'heart' | 'circle';
  /** Date: whether a time of day is kept. */
  time?: boolean;
  /** Date: how the date is shown, in the viewer's locale (medium: "Mar 1, 2026"; short: "03/01/2026"; long; ISO). */
  dateFormat?: 'medium' | 'short' | 'long' | 'iso';
  /** Member: whether several members may be chosen. */
  multiple?: boolean;
  /** Formula, lookup, rollup: what the field holds, inferred from the expression and the referenced fields and stored by the server (resultTypes.ts). */
  resultType?: 'number' | 'text' | 'boolean' | 'date' | 'list';
  /** Formula: it reads now() or today(), so it is recomputed after midnight in the base's time zone. */
  volatile?: boolean;
  /** Rollup: a formula over the related rows' fields; only rows where it holds are rolled up. */
  where?: string;
  [key: string]: unknown;
}

export interface FieldDef {
  id: string;
  name: string;
  type: FieldType;
  config: FieldConfig;
  description?: string;
  /** Viewers of a shared base cannot edit the cells of a read-only field. */
  readOnly?: boolean;
  /** A deleted field stays as a tombstone until the server strips its cells, so a stale device cannot bring it back. */
  deleted?: boolean;
}

export type ViewType = 'grid' | 'kanban' | 'gallery' | 'calendar' | 'timeline' | 'form' | 'chart' | 'dashboard' | 'pivot';

/** A condition on one field, or a group of conditions joined with all (and) or any (or). Groups nest three deep. */
export type FilterNode = { all: FilterNode[] } | { any: FilterNode[] } | { field: string; op: string; value?: unknown };

export interface SortSpec {
  field: string;
  dir: 'asc' | 'desc';
}

export type DateBucket = 'day' | 'week' | 'month' | 'quarter' | 'year';

export interface GroupSpec {
  field: string;
  dir: 'asc' | 'desc';
  bucket?: DateBucket;
  /** Group keys the view hides. */
  hidden?: string[];
}

export type Aggregate =
  | 'none'
  | 'count'
  | 'countValues'
  | 'countUnique'
  | 'empty'
  | 'filled'
  | 'percentEmpty'
  | 'percentFilled'
  | 'sum'
  | 'average'
  | 'min'
  | 'max'
  | 'median'
  | 'range'
  | 'earliest'
  | 'latest'
  | 'checked';

/** How one field shows in a view: hidden, how wide, frozen (kept on the left while the grid scrolls sideways), whether its cells wrap, and its footer aggregate. */
export interface ViewField {
  id: string;
  hidden?: boolean;
  width?: number;
  pinned?: boolean;
  /** Grid: the cells wrap their text onto more lines (as many as the row height holds). */
  wrap?: boolean;
  aggregate?: Aggregate;
}

export type RowHeight = 'short' | 'medium' | 'tall';

/** A conditional color: rows (or one cell) matching the filter get the color token; or, for a number field, a color scale or data bars over its values. */
export interface ConditionalColor {
  id: string;
  /** `filter` (the default) tints what matches; `scale` shades each cell of `field` between two or three hues by its value; `bar` draws a data bar in it. */
  kind?: 'filter' | 'scale' | 'bar';
  filter: FilterNode;
  target: 'row' | 'cell';
  /** The field whose cell is colored (target `cell`, and every scale and bar). */
  field?: string;
  /** A tag color token name (the bar's hue for a data bar). */
  color: string;
  /** A color scale's hues, low to high: two, or three with a midpoint at the median. */
  scale?: string[];
}

export interface ViewDef {
  id: string;
  name: string;
  type: ViewType;
  /** A locked view cannot be changed or deleted until it is unlocked (by the person who locked it, or an admin); the server enforces it (`patch.EnforceViewLocks`) and the client refuses such edits first (locks.ts). */
  locked?: boolean;
  filter: FilterNode;
  sorts: SortSpec[];
  groups: GroupSpec[];
  fields: ViewField[];
  rowHeight?: RowHeight;
  colors: ConditionalColor[];
  /** View-type specific settings. */
  config: Record<string, unknown>;
}

export interface BaseDoc {
  version: 1;
  primaryField: string;
  fields: Record<string, FieldDef>;
  fieldOrder: string[];
  views: Record<string, ViewDef>;
  viewOrder: string[];
  autoSeq: number;
  /** The base's IANA time zone: the day today() formulas use and their after-midnight recompute follows. */
  timeZone?: string;
  /** Everything else the document holds, kept as it is. */
  [key: string]: unknown;
}

/** A cell as stored: JSON by field type (string, number, boolean, id, list of ids, `{start, end}` or a list of files). */
export type CellValue = unknown;

/** A row as the server and the local store hold it. `hlc` has one clock per cell, plus `_order` and `_del`. */
export interface BaseRow {
  id: string;
  base: string;
  workspace: string;
  order: string;
  parentRow: string;
  data: Record<string, CellValue>;
  calc: Record<string, CellValue>;
  hlc: Record<string, string>;
  seq: number;
  created: string;
  updated: string;
  createdBy: string;
  updatedBy: string;
  /** ISO time of the soft delete, or ''. */
  deleted: string;
}

/** An empty filter: every row matches. */
export const NO_FILTER: FilterNode = { all: [] };

/** A fresh id for a field or a view: `f_` or `v_` and eight base-36 characters. */
export function newBaseId(prefix: 'f' | 'v' | 'o' | 'c'): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return `${prefix}_${Array.from(bytes, (b) => (b % 36).toString(36)).join('')}`;
}

/** A grid view with nothing set: every field in schema order, no filter, no sort. */
export function newViewDef(id: string, name: string, type: ViewType = 'grid'): ViewDef {
  return { id, name, type, filter: NO_FILTER, sorts: [], groups: [], fields: [], colors: [], config: {} };
}

/** A new, empty base: a primary "Name" field and one grid view, in the creator's time zone. */
export function emptyBaseDoc(timeZone = browserTimeZone()): BaseDoc {
  const field = newBaseId('f');
  const view = newBaseId('v');
  return {
    version: 1,
    primaryField: field,
    fields: { [field]: { id: field, name: 'Name', type: 'text', config: {} } },
    fieldOrder: [field],
    views: { [view]: newViewDef(view, 'Grid') },
    viewOrder: [view],
    autoSeq: 1,
    ...(timeZone ? { timeZone } : {}),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readFilter(value: unknown): FilterNode {
  if (isRecord(value) && (Array.isArray(value.all) || Array.isArray(value.any) || typeof value.field === 'string')) return value as FilterNode;
  return NO_FILTER;
}

function readView(id: string, value: unknown): ViewDef {
  const v = isRecord(value) ? value : {};
  const type = typeof v.type === 'string' ? (v.type as ViewType) : 'grid';
  const base = newViewDef(id, typeof v.name === 'string' ? v.name : 'View', type);
  return {
    ...v,
    ...base,
    id,
    name: base.name,
    type,
    locked: v.locked === true ? true : undefined,
    filter: readFilter(v.filter),
    sorts: Array.isArray(v.sorts) ? (v.sorts as SortSpec[]) : [],
    groups: Array.isArray(v.groups) ? (v.groups as GroupSpec[]) : [],
    fields: Array.isArray(v.fields) ? (v.fields as ViewField[]) : [],
    rowHeight: v.rowHeight === 'medium' || v.rowHeight === 'tall' || v.rowHeight === 'short' ? v.rowHeight : undefined,
    colors: Array.isArray(v.colors) ? (v.colors as ConditionalColor[]) : [],
    config: isRecord(v.config) ? v.config : {},
  } satisfies ViewDef;
}

function readField(id: string, value: unknown): FieldDef {
  const f = isRecord(value) ? value : {};
  return {
    ...f,
    id,
    name: typeof f.name === 'string' ? f.name : 'Field',
    type: typeof f.type === 'string' ? (f.type as FieldType) : 'text',
    config: isRecord(f.config) ? (f.config as FieldConfig) : {},
  };
}

/** Reads a stored document defensively: unknown keys stay, missing parts get their defaults. An unreadable document is an empty base. */
export function readBaseDoc(json: string | null | undefined): BaseDoc {
  let raw: Record<string, unknown> = {};
  if (json) {
    try {
      const parsed: unknown = JSON.parse(json);
      if (isRecord(parsed)) raw = parsed;
    } catch {
      // Not JSON: the base reads as empty, and the next write replaces it.
    }
  }
  const fieldsRaw = isRecord(raw.fields) ? raw.fields : {};
  const viewsRaw = isRecord(raw.views) ? raw.views : {};
  const fields: Record<string, FieldDef> = {};
  for (const [id, value] of Object.entries(fieldsRaw)) fields[id] = readField(id, value);
  const views: Record<string, ViewDef> = {};
  for (const [id, value] of Object.entries(viewsRaw)) views[id] = readView(id, value);

  // Order lists name what exists, then whatever the list forgot.
  const order = (list: unknown, keys: string[]): string[] => {
    const named = Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string' && keys.includes(id)) : [];
    return [...named, ...keys.filter((id) => !named.includes(id))];
  };
  const fieldOrder = order(raw.fieldOrder, Object.keys(fields));
  const viewOrder = order(raw.viewOrder, Object.keys(views));
  const primary = typeof raw.primaryField === 'string' && fields[raw.primaryField] ? raw.primaryField : (fieldOrder[0] ?? '');
  return { ...raw, version: 1, primaryField: primary, fields, fieldOrder, views, viewOrder, autoSeq: typeof raw.autoSeq === 'number' ? raw.autoSeq : 1, timeZone: typeof raw.timeZone === 'string' && raw.timeZone !== '' ? raw.timeZone : undefined };
}

/** The live fields of a base in display order. */
export function liveFields(doc: BaseDoc): FieldDef[] {
  return doc.fieldOrder.flatMap((id) => {
    const field = doc.fields[id];
    return field && !field.deleted ? [field] : [];
  });
}
