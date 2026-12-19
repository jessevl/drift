/**
 * @file pivotSpec.ts
 * @description The `PivotSpec` stored in a pivot view's `config.pivot` (and in dashboard pivot blocks): rows, columns and values, the "show as" mode, subtotals, totals, collapsed row groups and heat shading; a reader that drops what no longer exists and fills in defaults, and the builder of the `/pivot` request. Pure functions, so every option has a unit test.
 * Used by: the pivot view, its settings, the dashboard's pivot block and the base embed.
 */
import type { AggregateMeasure, PivotDimRequest, PivotRequest } from '@/api/baseRowsApi';
import { liveFields, type BaseDoc, type DateBucket, type FieldDef, type FilterNode } from '@/items/bases/types';
import { isValueField, type ChartAgg } from '../charts/chartSpec';

/** How a cell shows its value: as it is, or as a share of its row, its column or the whole. */
export type PivotShow = 'value' | 'row' | 'col' | 'total';
export type PivotSort = 'key' | 'total';

export interface PivotDimSpec {
  field: string;
  bucket: DateBucket;
  /** Keys shown before the rest fold into "Other" (at most 200). */
  limit: number;
  sort: PivotSort;
  dir: 'asc' | 'desc';
}

export interface PivotMeasureSpec {
  agg: ChartAgg;
  /** Empty for a count of rows. */
  field: string;
}

export interface PivotSpec {
  rows: PivotDimSpec[];
  cols: PivotDimSpec[];
  /** One to four values. */
  measures: PivotMeasureSpec[];
  show: PivotShow;
  subtotals: boolean;
  /** A total column, a total row and the grand total. */
  totals: boolean;
  /** Row groups (keys of the first row field) shown collapsed to their subtotal. */
  collapsed: string[];
  /** Shades the cells from light to dark by their value. */
  heat: boolean;
}

export const MAX_PIVOT_DIMS = 3;
export const MAX_PIVOT_MEASURES = 4;
export const PIVOT_LIMITS = [10, 20, 50, 100, 200] as const;
const AGGS: ChartAgg[] = ['count', 'sum', 'average', 'median', 'min', 'max', 'countUnique', 'percentChecked'];
const BUCKETS: DateBucket[] = ['day', 'week', 'month', 'quarter', 'year'];
/** Types whose values can be a row or a column: the chart axes plus members, relations and the row authors (the server names them). */
const DIM_TYPES = new Set(['select', 'multiSelect', 'status', 'date', 'checkbox', 'text', 'number', 'rating', 'progress', 'createdTime', 'lastEditedTime', 'formula', 'rollup', 'lookup', 'url', 'email', 'member', 'relation', 'createdBy', 'lastEditedBy']);

export const isDimField = (f: FieldDef): boolean => DIM_TYPES.has(f.type);
/** A date field, or a formula, lookup or rollup whose result is a date: grouped by date buckets. */
export const isDateDim = (f: FieldDef | undefined): boolean => f !== undefined && (f.type === 'date' || f.type === 'createdTime' || f.type === 'lastEditedTime' || f.config.resultType === 'date');

const rec = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const live = (doc: BaseDoc, id: unknown): id is string => typeof id === 'string' && Boolean(doc.fields[id] && !doc.fields[id].deleted);

/** A dimension as a new pivot starts it: dates by month in order, choices in option order, anything else by size. */
export function newDim(doc: BaseDoc, field: string, limit: number): PivotDimSpec {
  const f = doc.fields[field];
  const ordered = isDateDim(f) || f?.type === 'select' || f?.type === 'status' || f?.type === 'checkbox';
  return { field, bucket: 'month', limit, sort: ordered ? 'key' : 'total', dir: ordered ? 'asc' : 'desc' };
}

function readDims(doc: BaseDoc, raw: unknown, limit: number): PivotDimSpec[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((v): PivotDimSpec[] => {
    const d = rec(v);
    if (!live(doc, d.field) || !isDimField(doc.fields[d.field] as FieldDef)) return [];
    const base = newDim(doc, d.field, limit);
    return [
      {
        field: d.field,
        bucket: BUCKETS.find((b) => b === d.bucket) ?? base.bucket,
        limit: typeof d.limit === 'number' && d.limit >= 1 ? Math.min(200, Math.round(d.limit)) : limit,
        sort: d.sort === 'key' || d.sort === 'total' ? d.sort : base.sort,
        dir: d.dir === 'asc' || d.dir === 'desc' ? d.dir : base.dir,
      },
    ];
  });
}

/** Reads a stored spec: fields that are gone drop out, a field is a dimension once, at most three dimensions and four values. */
export function readPivotSpec(doc: BaseDoc, raw: unknown): PivotSpec {
  const c = rec(raw);
  const seen = new Set<string>();
  const once = (d: PivotDimSpec) => {
    const key = `${d.field}.${isDateDim(doc.fields[d.field]) ? d.bucket : ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  };
  const rows = readDims(doc, c.rows, 50).filter(once).slice(0, MAX_PIVOT_DIMS - 1);
  const cols = readDims(doc, c.cols, 20).filter(once).slice(0, MAX_PIVOT_DIMS - rows.length);
  const measures = (Array.isArray(c.measures) ? c.measures : []).flatMap((v): PivotMeasureSpec[] => {
    const m = rec(v);
    const agg = AGGS.find((a) => a === m.agg);
    if (!agg) return [];
    if (agg === 'count') return [{ agg, field: '' }];
    return live(doc, m.field) ? [{ agg, field: m.field }] : [];
  });
  return {
    rows,
    cols,
    measures: (measures.length > 0 ? measures : [{ agg: 'count' as const, field: '' }]).slice(0, MAX_PIVOT_MEASURES),
    show: c.show === 'row' || c.show === 'col' || c.show === 'total' ? c.show : 'value',
    subtotals: c.subtotals !== false,
    totals: c.totals !== false,
    collapsed: Array.isArray(c.collapsed) ? c.collapsed.filter((k): k is string => typeof k === 'string') : [],
    heat: c.heat === true,
  };
}

/** A new pivot: rows by the first choice field, columns by the first date (by month), a count of rows. */
export function defaultPivotSpec(doc: BaseDoc): PivotSpec {
  const fields = liveFields(doc);
  const row = fields.find((f) => f.type === 'select' || f.type === 'status') ?? fields.find((f) => isDimField(f) && !isDateDim(f));
  const col = fields.find((f) => isDateDim(f) && f.id !== row?.id);
  const value = fields.find(isValueField);
  return readPivotSpec(doc, {
    rows: row ? [newDim(doc, row.id, 50)] : [],
    cols: col ? [newDim(doc, col.id, 20)] : [],
    measures: value ? [{ agg: 'count' }, { agg: 'sum', field: value.id }] : [{ agg: 'count' }],
  });
}

/** Whether the spec has a row or a column to group by. */
export const isPivotComplete = (spec: PivotSpec): boolean => spec.rows.length + spec.cols.length > 0;

/** The `/pivot` request of a spec: the dimensions, the values, the totals the display and the "show as" mode need. */
export function buildPivotRequest(doc: BaseDoc, spec: PivotSpec, baseFilter: FilterNode | undefined, search = '', today = new Date()): PivotRequest {
  const dim = (d: PivotDimSpec): PivotDimRequest => ({ field: d.field, ...(isDateDim(doc.fields[d.field]) ? { bucket: d.bucket } : {}), limit: d.limit, sort: d.sort, dir: d.dir });
  const measures: AggregateMeasure[] = spec.measures.map((m) => (m.agg === 'count' ? { agg: 'count' } : { agg: m.agg, field: m.field }));
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    rows: spec.rows.map(dim),
    cols: spec.cols.map(dim),
    measures,
    ...(baseFilter ? { filter: baseFilter } : {}),
    ...(search ? { search } : {}),
    totals: { rows: spec.totals || spec.show === 'row', cols: spec.totals || spec.show === 'col', grand: spec.totals || spec.show === 'total', subtotals: spec.subtotals },
    today: `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`,
  };
}

const AGG_NAMES: Record<ChartAgg, string> = { count: 'Count', sum: 'Sum', average: 'Average', median: 'Median', min: 'Min', max: 'Max', countUnique: 'Unique', percentChecked: 'Percent checked' };

/** "Count", "Sum of Price". */
export function measureLabel(doc: BaseDoc, m: PivotMeasureSpec): string {
  return m.agg === 'count' ? 'Count' : `${AGG_NAMES[m.agg]} of ${doc.fields[m.field]?.name ?? 'field'}`;
}
