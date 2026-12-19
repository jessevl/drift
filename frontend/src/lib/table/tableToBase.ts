/**
 * @file tableToBase.ts
 * @description Turns a page's table element into the document and rows of a base (`.dbase`), and reads which database features an older table still carries (types, filters, sorting, totals, column names) so the editor can offer the conversion.
 *
 * Pure: no React, no network. The editor's convert flow creates the item and sends the rows. The table does not
 * read the props named here; a document saved in an older format keeps them in its JSON, and this module is
 * the one place that still understands them.
 * Used by: the table plugin (convert flow, compatibility banner).
 */
import type { BaseDoc, CellValue, FieldConfig, FieldDef, FieldType, FilterNode, SelectOption, ViewDef, ViewField } from '@/items/bases/types';
import { NO_FILTER, newBaseId, newViewDef } from '@/items/bases/types';
import { parseDateTime } from './columnReading';
import { detectKind } from './detectKind';
import { analyzeNumber, parseDate } from './parseValues';
import type { NumberFormat } from './numberFormat';
import { hueAt, toHue } from '@frameer/lib/hues';

/** A table element as the editor stores it. */
export interface ConvertibleTable {
  children?: unknown;
  props?: Record<string, unknown>;
}

export interface ConversionReport {
  /** Sentences for the confirmation sheet: what was read as what, and what did not carry over. */
  notes: string[];
  /** Columns with cells that could not be read as the column's type, so the column stays text. */
  unreadable: { column: string; count: number }[];
  /** Body rows with no text at all, left out. */
  emptyRows: number;
}

export interface ConvertedField {
  id: string;
  name: string;
  type: FieldType;
}

export interface TableConversion {
  doc: BaseDoc;
  /** Cells by field id, in table order. The server gives them their order and ids. */
  rows: Record<string, CellValue>[];
  fields: ConvertedField[];
  report: ConversionReport;
}

// ---------------------------------------------------------------------------
// Reading the element
// ---------------------------------------------------------------------------

type Node = { children?: unknown; props?: Record<string, unknown>; text?: unknown };
const asNodes = (value: unknown): Node[] => (Array.isArray(value) ? (value as Node[]) : []);

function textOf(node: Node): string {
  if (typeof node.text === 'string') return node.text;
  return asNodes(node.children).map(textOf).join('');
}

const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

/** The table's cell texts, rows by columns (ragged rows are padded). */
function readGrid(table: ConvertibleTable): { cells: string[][]; widths: number[] } {
  const rows = asNodes(table.children).map((row) => asNodes(row.children));
  const columns = Math.max(0, ...rows.map((row) => row.length));
  const cells = rows.map((row) => Array.from({ length: columns }, (_, i) => (row[i] ? textOf(row[i] as Node) : '')));
  const widths = Array.from({ length: columns }, (_, i) => {
    const width = rows[0]?.[i]?.props?.width;
    return typeof width === 'number' ? width : 200;
  });
  return { cells, widths };
}

// ---------------------------------------------------------------------------
// Database features of older tables
// ---------------------------------------------------------------------------

type LegacyType = 'text' | 'number' | 'date' | 'select' | 'multi-select' | 'page';
const LEGACY_TYPES = new Set<string>(['text', 'number', 'date', 'select', 'multi-select', 'page']);

interface LegacyFilter {
  type?: string;
  value?: unknown;
  operator?: string;
}

/** What an older table can hold that the table block does not show. */
export interface DatabaseFeatures {
  typedColumns: boolean;
  filtered: boolean;
  sorted: boolean;
  totals: boolean;
  columnNames: boolean;
  /** Any of the above. */
  any: boolean;
  /** Sentence listing them, for the banner. */
  summary: string;
}

const hasKeys = (value: unknown): boolean => Object.keys(record(value)).length > 0;

/** Reads which database features a table carries. A table made by the simple table has none. */
export function databaseFeatures(table: ConvertibleTable): DatabaseFeatures {
  const props = record(table.props);
  const typedColumns = Object.values(record(props.columnTypes)).some((t) => t !== 'text');
  const filtered = Object.values(record(props.columnFilters)).some((f) => hasKeys(f));
  const sorted = hasKeys(props.sortInfo) && record(props.sortInfo).direction !== null;
  const totals = props.showCalculationRow === true && hasKeys(props.columnAggregations);
  const columnNames = Object.values(record(props.columnNames)).some((n) => typeof n === 'string' && n.trim() !== '');
  const used = [typedColumns && 'types', filtered && 'filters', sorted && 'sorting', totals && 'totals', columnNames && 'column names'].filter((x): x is string => x !== false);
  return { typedColumns, filtered, sorted, totals, columnNames, any: used.length > 0, summary: used.join(', ') };
}

// ---------------------------------------------------------------------------
// Conversion
// ---------------------------------------------------------------------------

/** The editor palette's names and the base's hue names are the same words; anything else is read by `toHue`. */
const colorToken = (name: unknown): string | undefined => (typeof name === 'string' ? (toHue(name) ?? undefined) : undefined);

interface ColumnPlan {
  name: string;
  type: FieldType;
  config: FieldConfig;
  /** Reads one cell's text into a value; null for an empty cell, undefined when the text does not fit the type. */
  read: (text: string) => CellValue | undefined;
}

const textColumn = (name: string, type: FieldType = 'text'): ColumnPlan => ({ name, type, config: {}, read: (text) => (text.trim() === '' ? null : text) });

function uniqueNames(names: string[]): string[] {
  const seen = new Set<string>();
  return names.map((name) => {
    let candidate = name;
    for (let n = 2; seen.has(candidate.toLowerCase()); n++) candidate = `${name} (${n})`;
    seen.add(candidate.toLowerCase());
    return candidate;
  });
}

function numberColumn(name: string, format: NumberFormat | undefined): ColumnPlan {
  const config: FieldConfig = { format: format?.style ?? 'number' };
  if (format?.currency) config.currency = format.currency;
  if (format?.decimals !== undefined) config.decimals = format.decimals;
  const percent = format?.style === 'percent';
  return {
    name,
    type: 'number',
    config,
    read: (text) => {
      if (text.trim() === '') return null;
      const parsed = analyzeNumber(text);
      if (!parsed) return undefined;
      // A base stores 12.5 for 12.5 percent; the table text said "12.5%" or held 0.125.
      return percent ? Number((parsed.value * 100).toPrecision(12)) : parsed.value;
    },
  };
}

function choiceColumn(name: string, type: 'select' | 'multiSelect', texts: string[], max = 200): ColumnPlan {
  const names: string[] = [];
  const seen = new Set<string>();
  for (const text of texts) {
    for (const part of type === 'multiSelect' ? text.split(',') : [text]) {
      const value = part.trim();
      if (value === '' || seen.has(value.toLowerCase()) || names.length >= max) continue;
      seen.add(value.toLowerCase());
      names.push(value);
    }
  }
  const options: SelectOption[] = names.map((n, i) => ({ id: newBaseId('o'), name: n, color: hueAt(i) }));
  const idOf = (value: string) => options.find((o) => o.name.toLowerCase() === value.trim().toLowerCase())?.id;
  return {
    name,
    type,
    config: { options },
    read: (text) => {
      if (text.trim() === '') return null;
      if (type === 'select') return idOf(text) ?? undefined;
      const ids = text.split(',').flatMap((part) => (part.trim() === '' ? [] : [idOf(part)]));
      return ids.includes(undefined) ? undefined : [...new Set(ids)];
    },
  };
}

/** The plan of one column: what its field is, from the stored type when there is one, else from what the cells look like. */
function planColumn(name: string, texts: string[], stored: unknown, format: NumberFormat | undefined): ColumnPlan {
  if (typeof stored === 'string' && LEGACY_TYPES.has(stored)) {
    switch (stored as LegacyType) {
      case 'text':
        return textColumn(name);
      case 'number':
        return numberColumn(name, format);
      case 'date':
        return { name, type: 'date', config: {}, read: (text) => (text.trim() === '' ? null : (parseDateTime(text) ?? undefined)) };
      case 'select':
        return choiceColumn(name, 'select', texts);
      case 'multi-select':
        return choiceColumn(name, 'multiSelect', texts);
      case 'page':
        return { name, type: 'page', config: {}, read: (text) => (text.trim() === '' ? null : [text.trim()]) };
    }
  }
  const found = detectKind(texts);
  switch (found.kind) {
    case 'number':
      return numberColumn(name, found.format);
    case 'date':
      return { name, type: 'date', config: {}, read: (text) => (text.trim() === '' ? null : (parseDateTime(text) ?? undefined)) };
    case 'select':
      return choiceColumn(name, 'select', texts);
    case 'checkbox':
      return { name, type: 'checkbox', config: {}, read: (text) => (text.trim() === '' ? null : ['true', 'yes'].includes(text.trim().toLowerCase())) };
    default:
      return textColumn(name, found.kind);
  }
}

/** An old column filter as a condition on the new field, or null when it has no equivalent. */
function filterNode(field: FieldDef, legacy: LegacyFilter): FilterNode | null {
  const operator = legacy.operator ?? 'eq';
  const raw = legacy.value;
  const values = (Array.isArray(raw) ? raw : [raw]).map((v) => String(v ?? '').trim()).filter((v) => v !== '');
  if (values.length === 0) return null;
  const optionIds = (field.config.options ?? []).filter((o) => values.some((v) => v.toLowerCase() === o.name.toLowerCase())).map((o) => o.id);
  switch (field.type) {
    case 'text':
    case 'longText':
      return { field: field.id, op: operator === 'contains' ? 'contains' : 'is', value: values[0] };
    case 'number': {
      const n = Number(values[0]);
      const op = ({ gt: 'gt', lt: 'lt', gte: 'gte', lte: 'lte' } as Record<string, string>)[operator] ?? 'eq';
      return Number.isFinite(n) ? { field: field.id, op, value: n } : null;
    }
    case 'date': {
      const iso = parseDate(values[0] ?? '');
      const op = ({ before: 'before', after: 'after' } as Record<string, string>)[operator] ?? 'is';
      return iso ? { field: field.id, op, value: iso } : null;
    }
    case 'select':
      return optionIds.length === 0 ? null : { field: field.id, op: operator === 'not_in' ? 'isNone' : 'isAny', value: optionIds };
    case 'multiSelect':
      return optionIds.length === 0 ? null : { field: field.id, op: operator === 'not_in' ? 'hasNone' : 'hasAny', value: optionIds };
    default:
      return null;
  }
}

const AGGREGATES: Record<string, ViewField['aggregate']> = { count: 'countValues', sum: 'sum', average: 'average', min: 'min', max: 'max', median: 'median' };

/** Turns a table element into a base: one field per column, one row per body row, and a grid view named "Table". */
export function tableToBase(table: ConvertibleTable): TableConversion {
  const props = record(table.props);
  const { cells, widths } = readGrid(table);
  const columnCount = widths.length;
  const headerRow = props.headerRow === true && cells.length > 1;
  const body = headerRow ? cells.slice(1) : cells;
  const columnNames = record(props.columnNames);
  const columnTypes = record(props.columnTypes);
  const columnFormats = record(props.columnFormats);
  const notes: string[] = [];
  const unreadable: ConversionReport['unreadable'] = [];

  // Names: the header row, else the names an older table stored, else "Column n".
  const names = uniqueNames(
    Array.from({ length: columnCount }, (_, c) => {
      const header = headerRow ? (cells[0]?.[c] ?? '').trim().replace(/\s+/g, ' ') : '';
      const stored = typeof columnNames[c] === 'string' ? (columnNames[c] as string).trim() : '';
      return header || stored || `Column ${c + 1}`;
    }),
  );

  const fields: Record<string, FieldDef> = {};
  const fieldOrder: string[] = [];
  const plans: ColumnPlan[] = [];
  for (let c = 0; c < columnCount; c++) {
    const texts = body.map((row) => row[c] ?? '');
    // The first column names the row, so it is always text.
    let plan = c === 0 ? textColumn(names[c] ?? '') : planColumn(names[c] ?? '', texts, columnTypes[c], columnFormats[c] as NumberFormat | undefined);
    if (c === 0 && columnTypes[c] !== undefined && columnTypes[c] !== 'text') notes.push(`"${plan.name}" names each row, so it is text.`);
    const failed = texts.filter((t) => plan.read(t) === undefined).length;
    if (failed > 0) {
      unreadable.push({ column: plan.name, count: failed });
      notes.push(`${failed} ${failed === 1 ? 'cell' : 'cells'} in "${plan.name}" could not be read as ${plan.type === 'multiSelect' ? 'choices' : plan.type}, so the column stays text.`);
      plan = textColumn(plan.name);
    }
    plans.push(plan);
    const id = newBaseId('f');
    fields[id] = { id, name: plan.name, type: plan.type, config: plan.config };
    fieldOrder.push(id);
  }
  if (columnCount === 0) {
    const id = newBaseId('f');
    fields[id] = { id, name: 'Name', type: 'text', config: {} };
    fieldOrder.push(id);
  }

  const rows: Record<string, CellValue>[] = [];
  let emptyRows = 0;
  for (const row of body) {
    const data: Record<string, CellValue> = {};
    plans.forEach((plan, c) => {
      const value = plan.read(row[c] ?? '');
      const id = fieldOrder[c];
      if (id !== undefined && value !== null && value !== undefined) data[id] = value;
    });
    if (Object.keys(data).length === 0) emptyRows += 1;
    else rows.push(data);
  }
  if (emptyRows > 0) notes.push(`${emptyRows} empty ${emptyRows === 1 ? 'row was' : 'rows were'} left out.`);

  // The view: "Table", with what the old table showed.
  const viewId = newBaseId('v');
  const view: ViewDef = newViewDef(viewId, 'Table');
  view.fields = fieldOrder.map((id, c) => ({ id, width: widths[c] ?? 200, ...(c === 0 && props.freezeFirstColumn === true ? { pinned: true } : {}) }));

  const conditions: FilterNode[] = [];
  for (const [index, legacy] of Object.entries(record(props.columnFilters))) {
    const field = fields[fieldOrder[Number(index)] ?? ''];
    const node = field ? filterNode(field, record(legacy) as LegacyFilter) : null;
    if (node) conditions.push(node);
    else if (hasKeys(legacy)) notes.push(`The filter on column ${Number(index) + 1} has no equivalent in a database and was left out.`);
  }
  if (conditions.length > 0) {
    view.filter = { all: conditions };
    notes.push(`${conditions.length === 1 ? 'The filter' : `${conditions.length} filters`} of the old table became the filter of the "Table" view.`);
  }

  const sort = record(props.sortInfo);
  const sortField = fieldOrder[typeof sort.columnIndex === 'number' ? sort.columnIndex : -1];
  if (sortField && (sort.direction === 'asc' || sort.direction === 'desc')) {
    view.sorts = [{ field: sortField, dir: sort.direction }];
    notes.push('The sort of the old table became the sort of the "Table" view.');
  }

  if (props.showCalculationRow === true) {
    for (const [index, agg] of Object.entries(record(props.columnAggregations))) {
      const id = fieldOrder[Number(index)];
      const aggregate = typeof agg === 'string' ? AGGREGATES[agg] : undefined;
      const viewField = view.fields.find((f) => f.id === id);
      if (!viewField || !aggregate) continue;
      if (aggregate !== 'countValues' && fields[viewField.id]?.type !== 'number') {
        notes.push(`The ${String(agg)} of column ${Number(index) + 1} needs numbers, so it was left out.`);
        continue;
      }
      viewField.aggregate = aggregate;
    }
  }

  for (const [index, color] of Object.entries(record(props.columnBackgroundColors))) {
    const token = colorToken(color);
    const id = fieldOrder[Number(index)];
    if (token && id) view.colors.push({ id: newBaseId('c'), filter: NO_FILTER, target: 'cell', field: id, color: token });
  }
  if (props.alternatingRows === true || hasKeys(props.columnAlignments)) notes.push('Alternating row colors and column alignment do not carry over.');

  const doc: BaseDoc = {
    version: 1,
    primaryField: fieldOrder[0] ?? '',
    fields,
    fieldOrder,
    views: { [viewId]: view },
    viewOrder: [viewId],
    autoSeq: 1,
  };
  return {
    doc,
    rows,
    fields: fieldOrder.map((id) => ({ id, name: fields[id]?.name ?? '', type: fields[id]?.type ?? 'text' })),
    report: { notes, unreadable, emptyRows },
  };
}
