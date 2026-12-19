/**
 * @file chartModel.ts
 * @description Turns the groups of an `/aggregate` answer into what a chart draws: ordered categories, series, values with cumulative and percent, filled date gaps, hidden groups, labels from option names and date buckets, the "Other" group last, and number formatting. Pure functions; the renderer and the data table both read the same model, so they never disagree.
 * Used by: the chart renderer, the data table, the chart view and the dashboard.
 */
import type { AggregateGroup } from '@/api/baseRowsApi';
import type { BaseDoc, DateBucket, FieldDef } from '@/items/bases/types';
import { isDateAxis, OTHER_KEY, type ChartSpec } from './chartSpec';
import { SERIES_COUNT } from './patterns';

export interface ChartCategory {
  key: string;
  label: string;
  /** Palette index, stable when other categories are hidden. */
  color: number;
}

export interface ChartSeries {
  key: string;
  label: string;
  /** Index into the palette, stable when other series are hidden. */
  color: number;
  hidden: boolean;
}

export interface ChartModel {
  categories: ChartCategory[];
  /** Every category in order with its hidden flag, so the legend can bring hidden ones back. */
  allCategories: (ChartCategory & { hidden: boolean })[];
  /** The series drawn (hidden ones left out). */
  series: ChartSeries[];
  /** Every series and its hidden flag, for the legend. */
  legend: ChartSeries[];
  /** `values[series][category]` after cumulative. */
  values: number[][];
  /** `percents[series][category]`: the share of all drawn values. */
  percents: number[][];
  /** Row counts per point, for the data table. */
  counts: number[][];
  total: number;
  xLabel: string;
  yLabel: string;
  truncated: boolean;
  /** Nothing to draw. */
  empty: boolean;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const keyOf = (v: string | number | null | undefined): string => (v === null || v === undefined ? '' : String(v));

/** The label of a date bucket key: "Sep 2026", "Q3 2026", "Sep 7". */
export function bucketLabel(key: string, bucket: DateBucket): string {
  if (key === '') return 'No value';
  const month = (m: string) => MONTHS[Number(m) - 1] ?? m;
  switch (bucket) {
    case 'day':
    case 'week':
      return /^\d{4}-\d{2}-\d{2}$/.test(key) ? `${month(key.slice(5, 7))} ${Number(key.slice(8, 10))}, ${key.slice(0, 4)}` : key;
    case 'month':
      return /^\d{4}-\d{2}$/.test(key) ? `${month(key.slice(5, 7))} ${key.slice(0, 4)}` : key;
    case 'quarter': {
      const m = /^(\d{4})-Q(\d)$/.exec(key);
      return m ? `Q${m[2]} ${m[1]}` : key;
    }
    case 'year':
      return key;
  }
}

/** The label of one group key of a field: an option's name, a checkbox state, a date bucket or the raw value. */
export function keyLabel(field: FieldDef | undefined, key: string, bucket: DateBucket): string {
  if (key === OTHER_KEY) return 'Other';
  if (!field) return key || 'No value';
  if (isDateAxis(field)) return bucketLabel(key, bucket);
  if (field.type === 'checkbox') return key === '1' ? 'Checked' : 'Unchecked';
  if (key === '') return 'No value';
  const option = field.config.options?.find((o) => o.id === key);
  return option?.name ?? key;
}

/** The next key after `key` in a date bucket, or null at the end of the calendar. */
function nextBucket(key: string, bucket: DateBucket): string | null {
  switch (bucket) {
    case 'day':
    case 'week': {
      const d = new Date(`${key}T00:00:00Z`);
      if (Number.isNaN(d.getTime())) return null;
      d.setUTCDate(d.getUTCDate() + (bucket === 'day' ? 1 : 7));
      return d.toISOString().slice(0, 10);
    }
    case 'month': {
      const y = Number(key.slice(0, 4));
      const m = Number(key.slice(5, 7));
      return m >= 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
    }
    case 'quarter': {
      const m = /^(\d{4})-Q(\d)$/.exec(key);
      if (!m) return null;
      return Number(m[2]) >= 4 ? `${Number(m[1]) + 1}-Q1` : `${m[1]}-Q${Number(m[2]) + 1}`;
    }
    case 'year':
      return String(Number(key) + 1);
  }
}

const MAX_FILL = 400;

/** The keys from the first to the last of `keys` with none missing; the keys unchanged when the range is too long. */
export function fillBuckets(keys: string[], bucket: DateBucket): string[] {
  const dated = keys.filter((k) => k !== '' && k !== OTHER_KEY).sort();
  const first = dated[0];
  const last = dated[dated.length - 1];
  if (first === undefined || last === undefined) return keys;
  const out: string[] = [];
  for (let k: string | null = first; k !== null && k <= last && out.length <= MAX_FILL; k = nextBucket(k, bucket)) out.push(k);
  if (out.length > MAX_FILL) return keys;
  return [...out, ...(keys.includes('') ? [''] : []), ...(keys.includes(OTHER_KEY) ? [OTHER_KEY] : [])];
}

function compareKeys(field: FieldDef | undefined, a: string, b: string): number {
  if (a === b) return 0;
  if (a === OTHER_KEY) return 1;
  if (b === OTHER_KEY) return -1;
  if (a === '') return 1;
  if (b === '') return -1;
  const options = field?.config.options;
  if (options) {
    const ia = options.findIndex((o) => o.id === a);
    const ib = options.findIndex((o) => o.id === b);
    if (ia >= 0 && ib >= 0) return ia - ib;
  }
  const na = Number(a);
  const nb = Number(b);
  if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
  return a < b ? -1 : 1;
}

/** Builds the model of a chart from the server's groups. */
export function buildChartModel(doc: BaseDoc, spec: ChartSpec, groups: AggregateGroup[], truncated: boolean): ChartModel {
  const xf = doc.fields[spec.x.field];
  const gf = spec.type === 'donut' || spec.type === 'number' ? undefined : doc.fields[spec.groupBy.field];
  const yf = doc.fields[spec.y.field];
  const yLabel = spec.y.agg === 'count' ? 'Count' : `${AGG_NAMES[spec.y.agg]} of ${yf?.name ?? 'field'}`;
  const xLabel = xf?.name ?? '';

  if (spec.type === 'number') {
    const value = groups[0]?.values[0] ?? 0;
    const label = spec.title || yLabel;
    return {
      categories: [{ key: '', label, color: 0 }],
      allCategories: [],
      series: [{ key: '', label: yLabel, color: 0, hidden: false }],
      legend: [],
      values: [[value]],
      percents: [[1]],
      counts: [[groups[0]?.count ?? 0]],
      total: value,
      xLabel,
      yLabel,
      truncated,
      empty: false,
    };
  }

  // Index the groups: x key, series key -> value and row count.
  const cells = new Map<string, { value: number; count: number }>();
  const xKeys = new Set<string>();
  const sKeys = new Set<string>();
  for (const g of groups) {
    const x = g.other?.[0] ? OTHER_KEY : keyOf(g.key[0]);
    const s = gf ? (g.other?.[1] ? OTHER_KEY : keyOf(g.key[1])) : '';
    xKeys.add(x);
    sKeys.add(s);
    const prev = cells.get(`${x}\u0000${s}`);
    cells.set(`${x}\u0000${s}`, {
      value: (prev?.value ?? 0) + (g.values[0] ?? 0),
      count: (prev?.count ?? 0) + g.count,
    });
  }

  let keys = [...xKeys];
  if (isDateAxis(xf) && !spec.x.omitZero) keys = fillBuckets(keys, spec.x.bucket);
  const hiddenX = new Set(spec.x.hidden);
  const sums = (k: string): number => [...sKeys].reduce((a, s) => a + (cells.get(`${k}\u0000${s}`)?.value ?? 0), 0);
  switch (spec.x.sort) {
    case 'desc':
      // "Other" stays last whatever the order.
      keys.sort((a, b) => (a === OTHER_KEY || b === OTHER_KEY ? compareKeys(xf, a, b) : compareKeys(xf, b, a)));
      break;
    case 'value':
      keys.sort((a, b) => (a === OTHER_KEY || b === OTHER_KEY ? compareKeys(xf, a, b) : sums(b) - sums(a) || compareKeys(xf, a, b)));
      break;
    default:
      keys.sort((a, b) => compareKeys(xf, a, b));
  }
  if (spec.x.omitZero) keys = keys.filter((k) => [...sKeys].some((s) => (cells.get(`${k}\u0000${s}`)?.count ?? 0) > 0 && (cells.get(`${k}\u0000${s}`)?.value ?? 0) !== 0));

  const shown = keys.filter((k) => !hiddenX.has(k));
  const allSeriesKeys = [...sKeys].sort((a, b) => compareKeys(gf, a, b));
  const hiddenS = new Set(spec.groupBy.hidden);
  const legend: ChartSeries[] = gf
    ? allSeriesKeys.map((key, color) => ({
        key,
        label: keyLabel(gf, key, 'month'),
        color: color % SERIES_COUNT,
        hidden: hiddenS.has(key),
      }))
    : [{ key: '', label: yLabel, color: 0, hidden: false }];
  const series = legend.filter((s) => !s.hidden);

  const raw = series.map((s) => shown.map((k) => cells.get(`${k}\u0000${s.key}`)?.value ?? 0));
  const counts = series.map((s) => shown.map((k) => cells.get(`${k}\u0000${s.key}`)?.count ?? 0));
  let total = 0;
  for (const row of raw) for (const v of row) total += Math.max(0, v);
  const percents = raw.map((row) => row.map((v) => (total > 0 ? Math.max(0, v) / total : 0)));
  const values = spec.y.cumulative
    ? raw.map((row) => {
        let run = 0;
        return row.map((v) => (run += v));
      })
    : raw;

  return {
    categories: shown.map((key) => ({
      key,
      label: keyLabel(xf, key, spec.x.bucket),
      color: keys.indexOf(key) % SERIES_COUNT,
    })),
    allCategories: keys.map((key, i) => ({
      key,
      label: keyLabel(xf, key, spec.x.bucket),
      color: i % SERIES_COUNT,
      hidden: hiddenX.has(key),
    })),
    series,
    legend,
    values,
    percents,
    counts,
    total,
    xLabel,
    yLabel,
    truncated,
    empty: shown.length === 0 || series.length === 0,
  };
}

const AGG_NAMES: Record<string, string> = {
  count: 'Count',
  sum: 'Sum',
  average: 'Average',
  median: 'Median',
  min: 'Min',
  max: 'Max',
  countUnique: 'Unique',
  percentChecked: 'Percent checked',
};

/** A value for a label or a tooltip, using the value field's currency or percent format when it has one. */
export function formatValue(spec: ChartSpec, yField: FieldDef | undefined, v: number): string {
  if (spec.y.agg === 'percentChecked') return `${Math.round(v * 10) / 10}%`;
  const cfg = yField?.config;
  if (spec.y.agg !== 'count' && spec.y.agg !== 'countUnique' && cfg?.format === 'currency') {
    try {
      return new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency: cfg.currency ?? 'USD',
        maximumFractionDigits: 2,
      }).format(v);
    } catch {
      // An unknown currency code falls through to a plain number.
    }
  }
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(v);
}

export const formatPercent = (share: number): string => `${Math.round(share * 1000) / 10}%`;

/** A one-sentence summary for the chart's accessible name. */
export function summarize(spec: ChartSpec, model: ChartModel): string {
  if (model.empty) return `${spec.title || 'Chart'}: no data`;
  const best = model.categories.reduce<{ i: number; v: number }>(
    (a, _c, i) => {
      const v = model.values.reduce((s, row) => s + (row[i] ?? 0), 0);
      return v > a.v ? { i, v } : a;
    },
    { i: 0, v: -Infinity },
  );
  const top = model.categories[best.i];
  const name = spec.title || 'Chart';
  if (spec.type === 'number') return `${name}: ${model.yLabel} ${model.values[0]?.[0] ?? 0}`;
  return `${name}: ${model.yLabel} by ${model.xLabel}, ${model.categories.length} groups${top ? `, highest ${top.label}` : ''}`;
}
