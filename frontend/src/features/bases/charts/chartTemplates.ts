/**
 * @file chartTemplates.ts
 * @description Ready-made charts for a base: each template looks for the fields it needs (a select or status, a date, one or two number fields) and offers itself only when they exist, so "Add chart" can start from "Rows by Status" or "Spending over time" instead of an empty spec. Pure; the result is a normal `ChartSpec` the user then edits.
 * Used by: the chart view's empty state, the settings panel and the dashboard's "Add chart" menu.
 */
import { liveFields, type BaseDoc, type FieldDef } from '@/items/bases/types';
import { isAxisField, isDateAxis, isValueField, readChartSpec, type ChartSpec } from './chartSpec';

export interface ChartTemplate {
  id: string;
  name: string;
  description: string;
  spec: ChartSpec;
}

/** The templates that fit the base's fields, in menu order. Always at least "Total rows". */
export function chartTemplates(doc: BaseDoc): ChartTemplate[] {
  const fields = liveFields(doc);
  const category = fields.find((f) => f.type === 'select' || f.type === 'status') ?? fields.find((f) => f.type === 'checkbox');
  const date = fields.find(isDateAxis);
  const numbers = fields.filter((f) => isValueField(f) && f.type !== 'autoNumber');
  const [first, second] = numbers;
  const out: ChartTemplate[] = [];
  const add = (id: string, name: string, description: string, raw: Record<string, unknown>) => out.push({ id, name, description, spec: readChartSpec(doc, { title: name, ...raw }) });
  const of = (f: FieldDef) => f.id;

  add('total', 'Total rows', 'The number of rows, compared with the previous period when there is a date', { type: 'number', ...(date ? { compare: { field: of(date), period: 'month' } } : {}) });
  if (category) {
    add('by-category', `Rows by ${category.name}`, 'A bar for each value', { type: 'bar', x: { field: of(category), sort: 'value' } });
    add('share', `Share by ${category.name}`, 'A donut of the same counts', { type: 'donut', x: { field: of(category) } });
  }
  if (date) {
    add('over-time', 'Rows over time', 'A line of rows per month', { type: 'line', x: { field: of(date), bucket: 'month' } });
    if (category) add('stacked-time', `Rows per month by ${category.name}`, 'Stacked bars per month', { type: 'bar', x: { field: of(date), bucket: 'month' }, groupBy: { field: of(category) } });
  }
  if (first) {
    if (category) {
      add('sum-by-category', `${first.name} by ${category.name}`, `Sum of ${first.name} for each value`, { type: 'bar', x: { field: of(category), sort: 'value' }, y: { agg: 'sum', field: of(first) } });
      add('median-by-category', `Median ${first.name} by ${category.name}`, `The typical ${first.name} for each value`, { type: 'barH', x: { field: of(category), sort: 'value' }, y: { agg: 'median', field: of(first) } });
    }
    if (date) add('running-total', `Running total of ${first.name}`, 'An area that adds up month by month', { type: 'area', x: { field: of(date), bucket: 'month' }, y: { agg: 'sum', field: of(first), cumulative: true } });
    add('total-sum', `Total ${first.name}`, `The sum of ${first.name}`, { type: 'number', y: { agg: 'sum', field: of(first) }, ...(date ? { compare: { field: of(date), period: 'month' } } : {}) });
  }
  if (first && second) {
    add('scatter', `${second.name} against ${first.name}`, 'One dot per row', { type: 'scatter', x: { field: of(first) }, y: { field: of(second) }, ...(category ? { groupBy: { field: of(category) } } : {}) });
  }
  return out.filter((t) => t.spec.type === 'number' || t.spec.x.field !== '').filter((t) => isAxisOk(doc, t.spec));
}

/** A template whose axis field was dropped by the reader (a type that cannot be an axis) is not offered. */
function isAxisOk(doc: BaseDoc, spec: ChartSpec): boolean {
  if (spec.type === 'number' || spec.type === 'scatter') return true;
  const f = doc.fields[spec.x.field];
  return f !== undefined && isAxisField(f);
}
