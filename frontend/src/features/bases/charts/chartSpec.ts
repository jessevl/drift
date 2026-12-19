/**
 * @file chartSpec.ts
 * @description The `ChartSpec` stored in a chart view's `config.chart` (and in dashboard blocks): its types, a reader that fills in defaults from the schema, and the builders of the `/aggregate` request and of the drill-down filter for one data point. Pure functions, so every option has a unit test.
 * Used by: the chart model, the chart view, the dashboard and the settings panel.
 */
import { liveFields, NO_FILTER, type BaseDoc, type DateBucket, type FieldDef, type FilterNode } from '@/items/bases/types';
import type { AggregateGroupBy, AggregateMeasure, AggregateRequest } from '@/api/baseRowsApi';

export type ChartType = 'bar' | 'barH' | 'line' | 'area' | 'donut' | 'number' | 'scatter';
export type ChartAgg = 'count' | 'sum' | 'average' | 'median' | 'min' | 'max' | 'countUnique' | 'percentChecked';
/** The period a number chart compares with the one before it. */
export type ComparePeriod = 'day' | 'week' | 'month' | 'quarter' | 'year';
export type ChartSort = 'manual' | 'asc' | 'desc' | 'value';
export type ChartHeight = 'S' | 'M' | 'L' | 'XL';
export type ChartGrid = 'none' | 'horizontal' | 'vertical' | 'both';
export type DataLabels = 'none' | 'value' | 'percent' | 'name';
export type BarMode = 'stacked' | 'grouped';

export interface ChartSpec {
  type: ChartType;
  title: string;
  x: {
    field: string;
    bucket: DateBucket;
    sort: ChartSort;
    omitZero: boolean;
    hidden: string[];
  };
  y: { agg: ChartAgg; field: string; omitZero: boolean; cumulative: boolean };
  groupBy: { field: string; hidden: string[] };
  /** Scatter only: a number field that sizes the dots (empty for equal dots). */
  sizeField: string;
  /** Number charts only: the date field and period that give "vs the previous period" (an empty field = off). */
  compare: { field: string; period: ComparePeriod };
  style: {
    height: ChartHeight;
    grid: ChartGrid;
    axisNames: boolean;
    dataLabels: DataLabels;
    smooth: boolean;
    gradient: boolean;
    /** Pattern fills over the series colors (an accessibility option; solid hue fills otherwise). */
    patterns: boolean;
    colorByValue: boolean;
    legend: boolean;
    bars: BarMode;
    centerValue: boolean;
    referenceLine: { value: number | null; label: string };
  };
  /** A chart-level filter on top of the view's filter. */
  filter: FilterNode;
}

export const CHART_TYPES: { type: ChartType; label: string }[] = [
  { type: 'bar', label: 'Vertical bar' },
  { type: 'barH', label: 'Horizontal bar' },
  { type: 'line', label: 'Line' },
  { type: 'area', label: 'Area' },
  { type: 'donut', label: 'Donut' },
  { type: 'number', label: 'Number' },
  { type: 'scatter', label: 'Scatter' },
];

export const HEIGHTS: Record<ChartHeight, number> = {
  S: 220,
  M: 320,
  L: 440,
  XL: 560,
};

/** The most axis keys the server returns; the rest are together in "Other". */
export const MAX_GROUPS = 200;
/** The most series keys the server returns; the rest are together in "Other". */
export const MAX_SERIES = 20;
/** The key the chart model gives the folded "Other" group (no cell holds it). */
export const OTHER_KEY = '\u0000other';
/** The most points one scatter request returns. */
export const MAX_POINTS = 2000;

export const COMPARE_PERIODS: ComparePeriod[] = ['day', 'week', 'month', 'quarter', 'year'];
const AGGS: ChartAgg[] = ['count', 'sum', 'average', 'median', 'min', 'max', 'countUnique', 'percentChecked'];
// A lookup is stored as a list of values, which SQL aggregates read as 0, so it is not offered as a measure.
const NUMERIC = new Set(['number', 'rating', 'progress', 'autoNumber', 'formula', 'rollup']);
/** Types whose values can be an axis (members and relations show raw ids, attachments have no value). */
const AXIS_TYPES = new Set(['select', 'multiSelect', 'status', 'date', 'checkbox', 'text', 'number', 'rating', 'progress', 'createdTime', 'lastEditedTime', 'formula', 'rollup', 'lookup', 'url', 'email']);

export const isAxisField = (f: FieldDef): boolean => AXIS_TYPES.has(f.type);
export const isValueField = (f: FieldDef): boolean => NUMERIC.has(f.type);
export const isDateAxis = (f: FieldDef | undefined): boolean => f !== undefined && (f.type === 'date' || f.type === 'createdTime' || f.type === 'lastEditedTime');

const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v : d);
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const rec = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const oneOf = <T extends string>(v: unknown, all: readonly T[], d: T): T => (all.includes(v as T) ? (v as T) : d);
const live = (doc: BaseDoc, id: string): boolean => Boolean(doc.fields[id] && !doc.fields[id].deleted);

/** The settings a new chart starts with: a bar chart counting rows by the first select, status or date field. */
export function defaultChartSpec(doc: BaseDoc): ChartSpec {
  const fields = liveFields(doc);
  const axis = fields.find((f) => f.type === 'select' || f.type === 'status') ?? fields.find(isDateAxis) ?? fields.find(isAxisField);
  return readChartSpec(doc, { x: { field: axis?.id ?? '' } });
}

/** Reads a stored spec, dropping fields that no longer exist and filling in defaults. */
export function readChartSpec(doc: BaseDoc, raw: unknown): ChartSpec {
  const c = rec(raw);
  const x = rec(c.x);
  const y = rec(c.y);
  const g = rec(c.groupBy);
  const s = rec(c.style);
  const ref = rec(s.referenceLine);
  const cmp = rec(c.compare);
  const xField = live(doc, str(x.field)) ? str(x.field) : '';
  const xDef = doc.fields[xField];
  const agg = oneOf(y.agg, AGGS, 'count');
  const yField = live(doc, str(y.field)) ? str(y.field) : '';
  return {
    type: oneOf(
      c.type,
      CHART_TYPES.map((t) => t.type),
      'bar',
    ),
    title: str(c.title),
    x: {
      field: xField,
      bucket: oneOf(x.bucket, ['day', 'week', 'month', 'quarter', 'year'] as const, 'month'),
      sort: oneOf(x.sort, ['manual', 'asc', 'desc', 'value'] as const, xDef && isDateAxis(xDef) ? 'asc' : 'manual'),
      omitZero: bool(x.omitZero, false),
      hidden: strs(x.hidden),
    },
    y: {
      agg: agg !== 'count' && !yField ? 'count' : agg,
      field: yField,
      omitZero: bool(y.omitZero, false),
      cumulative: bool(y.cumulative, false),
    },
    groupBy: {
      field: live(doc, str(g.field)) ? str(g.field) : '',
      hidden: strs(g.hidden),
    },
    sizeField: live(doc, str(c.sizeField)) ? str(c.sizeField) : '',
    compare: {
      field: live(doc, str(cmp.field)) && isDateAxis(doc.fields[str(cmp.field)]) ? str(cmp.field) : '',
      period: oneOf(cmp.period, COMPARE_PERIODS, 'month'),
    },
    style: {
      height: oneOf(s.height, ['S', 'M', 'L', 'XL'] as const, 'M'),
      grid: oneOf(s.grid, ['none', 'horizontal', 'vertical', 'both'] as const, 'horizontal'),
      axisNames: bool(s.axisNames, false),
      dataLabels: oneOf(s.dataLabels, ['none', 'value', 'percent', 'name'] as const, 'none'),
      smooth: bool(s.smooth, false),
      gradient: bool(s.gradient, false),
      patterns: bool(s.patterns, false),
      colorByValue: bool(s.colorByValue, false),
      legend: bool(s.legend, true),
      bars: oneOf(s.bars, ['stacked', 'grouped'] as const, 'stacked'),
      centerValue: bool(s.centerValue, true),
      referenceLine: {
        value: typeof ref.value === 'number' && Number.isFinite(ref.value) ? ref.value : null,
        label: str(ref.label),
      },
    },
    filter: typeof c.filter === 'object' && c.filter !== null ? (c.filter as FilterNode) : NO_FILTER,
  };
}

/** Whether the spec has what it needs to draw (a number chart needs no axis). */
export function isComplete(spec: ChartSpec): boolean {
  if (spec.type === 'scatter') return spec.x.field !== '' && spec.y.field !== '';
  return spec.type === 'number' || spec.x.field !== '';
}

/** The `points` part of a scatter's `/aggregate` request: the rows with both numbers, at most 2,000. */
export function buildPointsRequest(spec: ChartSpec, baseFilter: FilterNode | undefined, search = ''): AggregateRequest {
  const filters = [baseFilter, spec.filter].filter((f): f is FilterNode => f !== undefined);
  return {
    filter: { all: filters },
    search: search || undefined,
    points: {
      x: spec.x.field,
      y: spec.y.field,
      ...(spec.groupBy.field ? { group: spec.groupBy.field } : {}),
      ...(spec.sizeField ? { size: spec.sizeField } : {}),
    },
  };
}

const iso = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** The bucket key (as the server writes it) of the period that contains a local date. */
export function periodKey(date: Date, period: ComparePeriod): string {
  const day = iso(date);
  switch (period) {
    case 'day':
      return day;
    case 'week': {
      const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate() - ((date.getDay() + 6) % 7));
      return iso(monday);
    }
    case 'month':
      return day.slice(0, 7);
    case 'quarter':
      return `${day.slice(0, 4)}-Q${Math.floor(date.getMonth() / 3) + 1}`;
    case 'year':
      return day.slice(0, 4);
  }
}

/** The date ranges of the period containing `today` and of the one before it. */
export function comparePeriods(today: Date, period: ComparePeriod): { current: [string, string]; previous: [string, string] } | null {
  const current = bucketRange(periodKey(today, period), period);
  if (!current) return null;
  const [y, m, d] = current[0].split('-').map(Number);
  const before = new Date(y ?? 0, (m ?? 1) - 1, (d ?? 1) - 1);
  const previous = bucketRange(periodKey(before, period), period);
  return previous ? { current, previous } : null;
}

/** The change from `previous` to `current`: the difference and, unless the previous value is zero, the percent. */
export function compareChange(current: number, previous: number): { diff: number; percent: number | null; direction: 'up' | 'down' | 'same' } {
  const diff = current - previous;
  return {
    diff,
    percent: previous === 0 ? null : (diff / Math.abs(previous)) * 100,
    direction: diff > 0 ? 'up' : diff < 0 ? 'down' : 'same',
  };
}

export const PERIOD_NAMES: Record<ComparePeriod, string> = {
  day: 'yesterday',
  week: 'last week',
  month: 'last month',
  quarter: 'last quarter',
  year: 'last year',
};

/** The `/aggregate` request of a spec: the base filter and the chart filter, the axis (and series) as group-by, one measure. */
export function buildAggregateRequest(spec: ChartSpec, baseFilter: FilterNode | undefined, search = ''): AggregateRequest {
  const groupBy: AggregateGroupBy[] = [];
  if (spec.type !== 'number') {
    groupBy.push({
      field: spec.x.field,
      ...(spec.x.bucket ? { bucket: spec.x.bucket } : {}),
    });
    if (spec.groupBy.field && spec.type !== 'donut') groupBy.push({ field: spec.groupBy.field });
  }
  const measure: AggregateMeasure = spec.y.agg === 'count' ? { agg: 'count' } : { agg: spec.y.agg, field: spec.y.field };
  const filters = [baseFilter, spec.filter].filter((f): f is FilterNode => f !== undefined);
  return {
    filter: { all: filters },
    search: search || undefined,
    groupBy,
    measures: [measure],
    // The server keeps the first 200 axis keys in this order (a value sort keeps the biggest) and the 20 biggest series; the rest fold into "Other".
    sort: spec.x.sort === 'value' ? 'value' : 'key',
    dir: spec.x.sort === 'desc' || spec.x.sort === 'value' ? 'desc' : 'asc',
    limit: MAX_GROUPS,
    ...(groupBy.length > 0 ? { other: true, seriesLimit: MAX_SERIES } : {}),
  };
}

/** A copy of the spec whose chart filter also requires the compare date field to fall in [from, to]. */
export function withDateRange(spec: ChartSpec, range: [string, string]): ChartSpec {
  return {
    ...spec,
    filter: {
      all: [spec.filter, { field: spec.compare.field, op: 'between', value: range }],
    },
  };
}

/** The first and last day (YYYY-MM-DD) a date bucket key covers. */
export function bucketRange(key: string, bucket: DateBucket): [string, string] | null {
  const day = (d: Date) => d.toISOString().slice(0, 10);
  const parse = (s: string) => new Date(`${s}T00:00:00Z`);
  switch (bucket) {
    case 'day':
      return /^\d{4}-\d{2}-\d{2}$/.test(key) ? [key, key] : null;
    case 'week': {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
      const end = parse(key);
      end.setUTCDate(end.getUTCDate() + 6);
      return [key, day(end)];
    }
    case 'month': {
      if (!/^\d{4}-\d{2}$/.test(key)) return null;
      const end = new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)), 0));
      return [`${key}-01`, day(end)];
    }
    case 'quarter': {
      const m = /^(\d{4})-Q([1-4])$/.exec(key);
      if (!m) return null;
      const start = (Number(m[2]) - 1) * 3 + 1;
      const end = new Date(Date.UTC(Number(m[1]), start + 2, 0));
      return [`${m[1]}-${String(start).padStart(2, '0')}-01`, day(end)];
    }
    case 'year':
      return /^\d{4}$/.test(key) ? [`${key}-01-01`, `${key}-12-31`] : null;
  }
}

/** One condition that selects the rows of one group key of a field. */
export function keyCondition(field: FieldDef, key: string, bucket: DateBucket): FilterNode | null {
  if (isDateAxis(field)) {
    if (key === '') return { field: field.id, op: 'isEmpty' };
    const range = bucketRange(key, bucket);
    return range ? { field: field.id, op: 'between', value: range } : null;
  }
  if (field.type === 'checkbox') return { field: field.id, op: key === '1' ? 'checked' : 'unchecked' };
  if (key === '') return { field: field.id, op: 'isEmpty' };
  if (field.type === 'multiSelect') return { field: field.id, op: 'contains', value: key };
  if (field.type === 'number' || field.type === 'rating' || field.type === 'progress' || field.type === 'autoNumber') return { field: field.id, op: '=', value: Number(key) };
  return { field: field.id, op: 'is', value: key };
}

/** The rows of the "Other" group of a field: none of the keys shown on their own, and not empty. Null where a filter cannot say it (dates, lists, checkboxes). */
export function otherCondition(field: FieldDef, shown: string[]): FilterNode | null {
  const keys = shown.filter((k) => k !== '' && k !== OTHER_KEY);
  if (isDateAxis(field) || field.type === 'checkbox' || field.type === 'multiSelect' || field.type === 'relation' || field.config.resultType === 'list' || field.config.resultType === 'date') return null;
  const notEmpty: FilterNode = { field: field.id, op: 'isNotEmpty' };
  if (field.type === 'select' || field.type === 'status' || field.type === 'member' || field.type === 'createdBy' || field.type === 'lastEditedBy') return { all: [{ field: field.id, op: 'isNone', value: keys }, notEmpty] };
  const numeric = field.type === 'number' || field.type === 'rating' || field.type === 'progress' || field.type === 'autoNumber' || field.config.resultType === 'number';
  return { all: [...keys.map((k): FilterNode => (numeric ? { field: field.id, op: '!=', value: Number(k) } : { field: field.id, op: 'isNot', value: k })), notEmpty] };
}

/** The filter that lists the rows behind one data point: the base filter, the chart filter, the axis key and the series key. "Other" needs the keys shown on their own (`shown`); null when its rows cannot be written as a filter. */
export function drillFilter(doc: BaseDoc, spec: ChartSpec, baseFilter: FilterNode | undefined, xKey: string | null, seriesKey: string | null, shown: { x: string[]; series: string[] } = { x: [], series: [] }): FilterNode | null {
  const all: FilterNode[] = [];
  if (baseFilter) all.push(baseFilter);
  all.push(spec.filter);
  const add = (field: FieldDef | undefined, key: string | null, keys: string[]): boolean => {
    if (key === null || !field) return true;
    const c = key === OTHER_KEY ? otherCondition(field, keys) : keyCondition(field, key, spec.x.bucket);
    if (key === OTHER_KEY && !c) return false;
    if (c) all.push(c);
    return true;
  };
  if (!add(doc.fields[spec.x.field], xKey, shown.x)) return null;
  if (spec.type !== 'donut' && !add(doc.fields[spec.groupBy.field], seriesKey, shown.series)) return null;
  return { all };
}
