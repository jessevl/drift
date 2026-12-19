/**
 * @file aggregates.ts
 * @description Which footer aggregates a field offers, their names, how a result reads (numbers by the field's format, percentages, dates), and a cache of results by rows so a render that changes no row (an arrow key, a scroll) computes nothing. The calculation itself is `aggregateCells` in the shared evaluator.
 * Used by: the grid footer and group headers (serverAggregates.ts formats the server's results the same way), and their tests.
 */
import { aggregateCells } from '@/items/bases/evaluate';
import { formatDate, formatNumber } from '@/items/bases/format';
import type { Aggregate, BaseRow, FieldDef } from '@/items/bases/types';

export const AGGREGATE_LABELS: Record<Aggregate, string> = {
  none: 'None',
  count: 'Count',
  countValues: 'Count values',
  countUnique: 'Count unique',
  empty: 'Empty',
  filled: 'Filled',
  percentEmpty: 'Percent empty',
  percentFilled: 'Percent filled',
  sum: 'Sum',
  average: 'Average',
  min: 'Min',
  max: 'Max',
  median: 'Median',
  range: 'Range',
  earliest: 'Earliest',
  latest: 'Latest',
  checked: 'Percent checked',
};

const NUMERIC = new Set(['number', 'rating', 'progress', 'autoNumber']);
const DATES = new Set(['date', 'createdTime', 'lastEditedTime']);

/** The aggregates that make sense for a field, in menu order. */
export function aggregatesFor(field: FieldDef): Aggregate[] {
  const common: Aggregate[] = ['none', 'count', 'countValues', 'countUnique', 'empty', 'filled', 'percentEmpty', 'percentFilled'];
  if (NUMERIC.has(field.type) || field.type === 'formula' || field.type === 'rollup') return [...common, 'sum', 'average', 'min', 'max', 'median', 'range'];
  if (DATES.has(field.type)) return [...common, 'earliest', 'latest'];
  if (field.type === 'checkbox') return [...common, 'checked'];
  return common;
}

/** The footer text of one column: "Sum 1,240", or '' when no aggregate is chosen or it does not apply. */
export function aggregateText(rows: BaseRow[], field: FieldDef, agg: Aggregate | undefined, valueText: AggregateCache = aggregateValueText): string {
  if (!agg || agg === 'none') return '';
  return `${AGGREGATE_LABELS[agg]} ${valueText(rows, field, agg)}`;
}

/** Just the result ("1,240"), for the sums on a group's header row where the column says what it is. */
export function aggregateValueText(rows: BaseRow[], field: FieldDef, agg: Aggregate): string {
  return formatAggregate(aggregateCells(rows, field, agg), field, agg);
}

/** How one aggregate result reads (a result from the device or from the server's `/aggregate`). */
export function formatAggregate(value: number | string | null, field: FieldDef, agg: Aggregate): string {
  if (value === null) return '–';
  let shown: string;
  if (agg === 'percentEmpty' || agg === 'percentFilled' || agg === 'checked') shown = `${Math.round(value as number)}%`;
  else if (agg === 'earliest' || agg === 'latest') shown = formatDate(value);
  else if (typeof value === 'number') shown = ['sum', 'average', 'min', 'max', 'median', 'range'].includes(agg) && NUMERIC.has(field.type) ? formatNumber(value, field) : new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value);
  else shown = String(value);
  return shown;
}

/** A cached `aggregateValueText`: a result is computed once per rows array, field and aggregate. */
export type AggregateCache = (rows: BaseRow[], field: FieldDef, agg: Aggregate) => string;

/**
 * A cache of aggregate texts keyed by the identity of the rows array (the grid's rows, a group's rows) and of the field
 * definition, so the footer and the group headers recompute only when their rows or the field change (a number format,
 * a type), not on every render.
 */
export function aggregateCache(): AggregateCache {
  const byRows = new WeakMap<BaseRow[], WeakMap<FieldDef, Map<Aggregate, string>>>();
  return (rows, field, agg) => {
    let byField = byRows.get(rows);
    if (!byField) {
      byField = new WeakMap();
      byRows.set(rows, byField);
    }
    let texts = byField.get(field);
    if (!texts) {
      texts = new Map();
      byField.set(field, texts);
    }
    let text = texts.get(agg);
    if (text === undefined) {
      text = aggregateValueText(rows, field, agg);
      texts.set(agg, text);
    }
    return text;
  };
}
