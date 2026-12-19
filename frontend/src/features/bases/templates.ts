/**
 * @file templates.ts
 * @description The templates a new base can start from (Budget tracker, CRM, Collection catalog, Reading list, Content calendar): a schema, views and a few sample rows each, built with fresh field ids.
 * Used by: the Bases landing.
 */
import { defaultConfig } from './docOps';
import { newBaseId, newViewDef, type BaseDoc, type CellValue, type DateBucket, type FieldConfig, type FieldDef, type FieldType, type ViewDef, type ViewType } from '@/items/bases/types';
import { hueAt } from '@frameer/lib/hues';

/** A chart a template view or dashboard block shows; fields are named by their template field name. Becomes a stored `ChartSpec` (the chart reader fills in the defaults). */
export interface TemplateChart {
  title: string;
  type: 'bar' | 'barH' | 'line' | 'area' | 'donut' | 'number' | 'scatter';
  x?: { field: string; bucket?: DateBucket; sort?: 'asc' | 'desc' | 'value' };
  y?: { agg: string; field?: string; cumulative?: boolean };
  groupBy?: string;
  /** Number charts: compare with the previous period of this date field. */
  compare?: { field: string; period: 'week' | 'month' | 'quarter' | 'year' };
}

/** A view a template adds besides the plain grid; fields are named by their template field name. */
export interface TemplateView {
  name: string;
  type: ViewType;
  /** Grid: group rows by a field (a date by a bucket). */
  group?: { field: string; bucket?: DateBucket };
  /** Grid: footer sums for these number fields. */
  sums?: string[];
  /** Kanban: the field that makes the columns. */
  columns?: string;
  /** Gallery: the attachment field used as the cover. */
  cover?: string;
  /** Card fields (kanban and gallery). */
  cardFields?: string[];
  /** Chart view: the chart. */
  chart?: TemplateChart;
  /** Dashboard view: one chart block each (numbers are one column wide, the others two). */
  blocks?: TemplateChart[];
}

export interface BaseTemplate {
  id: string;
  name: string;
  description: string;
  /** Field names (in order) with their types, then sample rows as arrays of values in that order. */
  fields: { name: string; type: FieldType; config?: FieldConfig }[];
  rows: CellValue[][];
  /** The field shown as the row title when it is not the first one. */
  primary?: string;
  /** Views in order; without any, one plain grid is made. */
  views?: TemplateView[];
}

const STATUS = (names: string[]): FieldConfig => ({ options: names.map((name, i) => ({ id: `o${i + 1}`, name, group: i === 0 ? 'todo' : i === names.length - 1 ? 'done' : 'doing' })) });
const SELECT = (names: string[]): FieldConfig => ({ options: names.map((name, i) => ({ id: `o${i + 1}`, name, color: hueAt(i + 1) })) });

export const BASE_TEMPLATES: BaseTemplate[] = [
  {
    id: 'budget',
    name: 'Budget tracker',
    description: 'Spending by month and category',
    fields: [
      { name: 'Description', type: 'text' },
      { name: 'Date', type: 'date' },
      { name: 'Category', type: 'select', config: SELECT(['Housing', 'Groceries', 'Transport', 'Utilities', 'Dining']) },
      { name: 'Amount', type: 'number', config: { format: 'currency', currency: 'USD', decimals: 2 } },
      { name: 'Account', type: 'select', config: SELECT(['Checking', 'Credit card', 'Savings']) },
      { name: 'Recurring', type: 'checkbox' },
      { name: 'Notes', type: 'longText' },
    ],
    rows: [
      ['Rent', '2026-09-01', 'o1', 1450, 'o1', true, 'Due on the first'],
      ['Weekly groceries', '2026-09-06', 'o2', 86.4, 'o2', false, ''],
      ['Electric bill', '2026-09-18', 'o4', 61.15, 'o1', true, ''],
      ['Rent', '2026-10-01', 'o1', 1450, 'o1', true, ''],
      ['Monthly transit pass', '2026-10-04', 'o3', 75, 'o2', true, ''],
      ['Weekly groceries', '2026-10-12', 'o2', 92.8, 'o2', false, ''],
      ['Dinner with friends', '2026-10-19', 'o5', 48.5, 'o2', false, 'Birthday'],
      ['Rent', '2026-11-01', 'o1', 1450, 'o1', true, ''],
      ['Internet', '2026-11-03', 'o4', 54.99, 'o1', true, ''],
      ['Weekly groceries', '2026-11-08', 'o2', 78.2, 'o2', false, ''],
    ],
    views: [
      { name: 'Grid', type: 'grid', group: { field: 'Date', bucket: 'month' }, sums: ['Amount'] },
      { name: 'By category', type: 'kanban', columns: 'Category', cardFields: ['Amount', 'Date'] },
      { name: 'Spending by month', type: 'chart', chart: { title: 'Spending by month', type: 'bar', x: { field: 'Date', bucket: 'month' }, y: { agg: 'sum', field: 'Amount' }, groupBy: 'Category' } },
      {
        name: 'Dashboard',
        type: 'dashboard',
        blocks: [
          { title: 'Spent', type: 'number', y: { agg: 'sum', field: 'Amount' }, compare: { field: 'Date', period: 'month' } },
          { title: 'By category', type: 'donut', x: { field: 'Category' }, y: { agg: 'sum', field: 'Amount' } },
          { title: 'Spending by month', type: 'area', x: { field: 'Date', bucket: 'month' }, y: { agg: 'sum', field: 'Amount', cumulative: true } },
        ],
      },
    ],
  },
  {
    id: 'crm',
    name: 'CRM',
    description: 'People and companies you talk to',
    fields: [
      { name: 'Name', type: 'text' },
      { name: 'Company', type: 'text' },
      { name: 'Stage', type: 'select', config: SELECT(['Lead', 'Talking', 'Customer']) },
      { name: 'Email', type: 'email' },
      { name: 'Last contact', type: 'date' },
    ],
    rows: [
      ['Ada Lovelace', 'Analytical Engines', 'o2', 'ada@example.com', '2026-10-12'],
      ['Grace Hopper', 'Compilers Ltd', 'o3', 'grace@example.com', '2026-09-30'],
      ['Alan Turing', 'Bombe & Co', 'o1', 'alan@example.com', ''],
    ],
  },
  {
    id: 'catalog',
    name: 'Collection catalog',
    description: 'Objects, their condition and where they are kept',
    fields: [
      { name: 'Object', type: 'text' },
      { name: 'Image', type: 'attachment' },
      { name: 'Maker', type: 'text' },
      { name: 'Year', type: 'number', config: { format: 'number', decimals: 0, grouping: false } },
      { name: 'Medium', type: 'text' },
      { name: 'Dimensions', type: 'text' },
      { name: 'Location', type: 'select', config: SELECT(['Gallery 1', 'Gallery 2', 'Storage', 'On loan']) },
      { name: 'Condition', type: 'select', config: SELECT(['Excellent', 'Good', 'Fair', 'Needs care']) },
      { name: 'Estimated value', type: 'number', config: { format: 'currency', currency: 'USD', decimals: 0 } },
      { name: 'Provenance', type: 'longText' },
      { name: 'Acquired', type: 'date' },
    ],
    rows: [
      ['Blue glazed vase', '', 'Unknown workshop', 1890, 'Glazed stoneware', '34 x 18 cm', 'o1', 'o2', 4200, 'Bought at an estate sale; earlier owners not recorded.', '2019-05-14'],
      ['Harbour at dusk', '', 'M. Okafor', 1957, 'Oil on canvas', '60 x 80 cm', 'o2', 'o1', 12500, "Donated by the artist's family.", '2021-02-03'],
      ['Pocket watch no. 212', '', 'Fenwick & Sons', 1912, 'Brass and enamel', '5 cm across', 'o3', 'o4', 950, 'Purchased from a private collector.', '2023-09-27'],
    ],
    views: [
      { name: 'Grid', type: 'grid' },
      { name: 'Gallery', type: 'gallery', cover: 'Image', cardFields: ['Maker', 'Year', 'Location'] },
    ],
  },
  {
    id: 'reading',
    name: 'Reading list',
    description: 'Books and articles to get to',
    fields: [
      { name: 'Title', type: 'text' },
      { name: 'Author', type: 'text' },
      { name: 'Status', type: 'status', config: STATUS(['To read', 'Reading', 'Finished']) },
      { name: 'Rating', type: 'rating' },
      { name: 'Link', type: 'url' },
    ],
    rows: [
      ['The Mythical Man-Month', 'Fred Brooks', 'o3', 5, ''],
      ['A Pattern Language', 'Christopher Alexander', 'o2', 0, ''],
      ['Gödel, Escher, Bach', 'Douglas Hofstadter', 'o1', 0, ''],
    ],
  },
  {
    id: 'content',
    name: 'Content calendar',
    description: 'What to publish and when',
    fields: [
      { name: 'Title', type: 'text' },
      { name: 'Publish on', type: 'date' },
      { name: 'Channel', type: 'multiSelect', config: SELECT(['Blog', 'Newsletter', 'Social']) },
      { name: 'Status', type: 'status', config: STATUS(['Idea', 'Drafting', 'Scheduled']) },
    ],
    rows: [
      ['Release notes', '2026-11-05', ['o1', 'o2'], 'o3'],
      ['Behind the scenes', '2026-11-12', ['o3'], 'o2'],
      ['Year in review', '2026-12-20', ['o1'], 'o1'],
    ],
  },
];

/** The stored chart settings of a template chart, with its field names turned into ids. */
function chartSpecOf(c: TemplateChart, idOf: (name: string) => string): Record<string, unknown> {
  return {
    type: c.type,
    title: c.title,
    ...(c.x ? { x: { field: idOf(c.x.field), ...(c.x.bucket ? { bucket: c.x.bucket } : {}), ...(c.x.sort ? { sort: c.x.sort } : {}) } } : {}),
    ...(c.y ? { y: { agg: c.y.agg, field: c.y.field ? idOf(c.y.field) : '', cumulative: c.y.cumulative === true } } : {}),
    ...(c.groupBy ? { groupBy: { field: idOf(c.groupBy) } } : {}),
    ...(c.compare ? { compare: { field: idOf(c.compare.field), period: c.compare.period } } : {}),
  };
}

/** The document and the rows (by field id) a template makes. */
export function buildTemplate(template: BaseTemplate): { doc: BaseDoc; rows: Record<string, CellValue>[] } {
  const defs: FieldDef[] = template.fields.map((f) => ({ id: newBaseId('f'), name: f.name, type: f.type, config: f.config ?? defaultConfig(f.type) }));
  const idOf = (name: string): string => defs.find((f) => f.name === name)?.id ?? '';
  const idsOf = (names: string[] | undefined): string[] => (names ?? []).map(idOf).filter((id) => id !== '');
  const views: ViewDef[] = (template.views ?? [{ name: 'Grid', type: 'grid' as const }]).map((v) => {
    const view = newViewDef(newBaseId('v'), v.name, v.type);
    if (v.group) view.groups = [{ field: idOf(v.group.field), dir: 'asc', bucket: v.group.bucket }];
    if (v.sums) view.fields = idsOf(v.sums).map((id) => ({ id, aggregate: 'sum' as const }));
    if (v.type === 'kanban') view.config = { groupField: idOf(v.columns ?? ''), cardFields: idsOf(v.cardFields) };
    if (v.type === 'chart' && v.chart) view.config = { chart: chartSpecOf(v.chart, idOf) };
    if (v.type === 'dashboard') {
      view.config = {
        blocks: (v.blocks ?? []).map((c) => ({ id: newBaseId('c'), kind: 'chart', span: c.type === 'number' ? 1 : 2, spec: chartSpecOf(c, idOf) })),
      };
    }
    if (v.type === 'gallery') view.config = { coverField: idOf(v.cover ?? ''), size: 'medium', fit: 'crop', cardFields: idsOf(v.cardFields) };
    return view;
  });
  const doc: BaseDoc = {
    version: 1,
    primaryField: idOf(template.primary ?? '') || defs[0]?.id || '',
    fields: Object.fromEntries(defs.map((f) => [f.id, f])),
    fieldOrder: defs.map((f) => f.id),
    views: Object.fromEntries(views.map((v) => [v.id, v])),
    viewOrder: views.map((v) => v.id),
    autoSeq: 1,
  };
  const rows = template.rows.map((values) => {
    const row: Record<string, CellValue> = {};
    defs.forEach((f, i) => {
      const v = values[i];
      if (v !== undefined && v !== '' && !(f.type === 'rating' && v === 0)) row[f.id] = v;
    });
    return row;
  });
  return { doc, rows };
}
