/**
 * @file convert.ts
 * @description Turns a parsed table and a column mapping into an import plan: the schema (the document with the new fields and select options, and the list of what was added), then the rows as cells keyed by field id, chunk by chunk, with an issue for every cell that did not fit.
 * Used by: the import session (in the worker), the linked-bases import, tests.
 *
 * Select-like columns first collect their distinct values and add them as options (an existing field gains the names it
 * lacks). Numbers and dates are read with the column's own rules (decimal comma, day-first dates); everything else with
 * the same `parseCellText` the grid uses for typing and pasting, so an import and a paste agree. A cell that does not fit
 * is left empty, its text is kept under `~<fieldId>` (shown muted, as a type conversion does) and it is reported.
 */
import { analyzeNumberWith, parseDateTime } from '@/lib/table/columnReading';
import { parseCellText } from '@/items/bases/format';
import type { BaseDoc, CellValue, FieldDef, FieldType, SelectOption } from '@/items/bases/types';
import { addField, addOption } from '../docOps';
import { importConfig, readRules, textOf, type ColumnHints, type ReadRules } from './detect';
import type { RawCell, Table } from './tabular';

export type ColumnTarget = { kind: 'skip' } | { kind: 'field'; fieldId: string } | { kind: 'new'; name: string; type: FieldType; formula?: string };

/** What a column can become: the types a cell can be typed or pasted into, and a formula translated from the workbook. */
export const IMPORT_TYPES: { type: FieldType; label: string }[] = [
  { type: 'text', label: 'Text' },
  { type: 'longText', label: 'Long text' },
  { type: 'number', label: 'Number' },
  { type: 'checkbox', label: 'Checkbox' },
  { type: 'select', label: 'Select' },
  { type: 'multiSelect', label: 'Multi-select' },
  { type: 'date', label: 'Date' },
  { type: 'url', label: 'URL' },
  { type: 'email', label: 'Email' },
  { type: 'phone', label: 'Phone' },
];

const IMPORTABLE = new Set<FieldType>(['text', 'longText', 'number', 'checkbox', 'select', 'multiSelect', 'status', 'date', 'rating', 'progress', 'url', 'email', 'phone']);

/** Whether cells of the field can be filled from a file. */
export function importable(field: FieldDef): boolean {
  return !field.deleted && !field.readOnly && IMPORTABLE.has(field.type);
}

export interface RowIssue {
  /** 1-based data row (the header row is not counted). */
  row: number;
  column: string;
  message: string;
}

/** Select-like fields stop gaining options here; the rest of the values are reported. */
export const MAX_OPTIONS = 200;
/** The report keeps this many issues; `issueCount` is the true total. */
export const MAX_ISSUES = 5000;

/** The fields and options an import adds to a document: what is merged into the live document, and what an undo removes. */
export interface DocAdditions {
  fields: FieldDef[];
  /** New options of fields that existed before, by field id. */
  options: Record<string, SelectOption[]>;
}

/** What a column of the file brings besides its values: workbook hints and how its text reads. */
export interface ColumnInfo {
  hints?: ColumnHints;
  read?: ReadRules;
}

export interface PlanSchema {
  doc: BaseDoc;
  added: DocAdditions;
  /** The field each column goes to, or null. */
  ids: (string | null)[];
  names: string[];
  read: ReadRules[];
  /** Sentences for the report: formulas that came in as values, and why. */
  notes: string[];
  /** Whether the document gained fields or options and must be saved before the rows are sent. */
  docChanged: boolean;
}

export interface PlannedRows {
  rows: Record<string, CellValue>[];
  /** The table row (0-based) each planned row came from. */
  sources: number[];
  issues: RowIssue[];
  issueCount: number;
  /** Rows with no value in any mapped column. */
  blankRows: number;
}

export interface ImportPlan extends PlanSchema, PlannedRows {}

const SELECT_LIKE = new Set<FieldType>(['select', 'multiSelect', 'status']);
const KEPT = '~';

/** Matches a suggested column name to an existing field by case-insensitive name. */
export function matchField(doc: BaseDoc, header: string): FieldDef | undefined {
  const wanted = header.trim().toLowerCase();
  return doc.fieldOrder.map((id) => doc.fields[id]).find((f): f is FieldDef => f !== undefined && importable(f) && f.name.trim().toLowerCase() === wanted);
}

/** A formula translated with `{#n}` standing for column n becomes `{Field name}`; null when a column it reads is not imported. */
function resolveFormula(formula: string, doc: BaseDoc, ids: (string | null)[]): string | null {
  let missing = false;
  const out = formula.replace(/\{#(\d+)\}/g, (_, n: string) => {
    const field = doc.fields[ids[Number(n)] ?? ''];
    if (!field) missing = true;
    return field ? `{${field.name}}` : '';
  });
  return missing ? null : out;
}

/** Adds the fields and options the mapping asks for. Formula columns come last, once every field they read has its name. */
export function planSchema(source: BaseDoc, table: Table, targets: ColumnTarget[], columns: ColumnInfo[] = []): PlanSchema {
  let doc = source;
  const ids: (string | null)[] = [];
  const names: string[] = [];
  const notes: string[] = [];
  const used = new Set<string>();
  const valuesOf = (col: number) => table.rows.map((r) => r[col] ?? null);
  const formulas: number[] = [];
  targets.forEach((target, col) => {
    names.push(table.headers[col] ?? `Column ${col + 1}`);
    if (target.kind === 'skip') return ids.push(null);
    if (target.kind === 'field') {
      const field = doc.fields[target.fieldId];
      if (!field || !importable(field) || used.has(field.id)) return ids.push(null);
      used.add(field.id);
      return ids.push(field.id);
    }
    if (target.type === 'formula') {
      formulas.push(col);
      return ids.push(null);
    }
    const added = addField(doc, target.name, target.type, importConfig(target.type, valuesOf(col), columns[col]?.hints));
    doc = added.doc;
    used.add(added.id);
    return ids.push(added.id);
  });
  for (const col of formulas) {
    const target = targets[col];
    if (target?.kind !== 'new') continue;
    const expression = target.formula ? resolveFormula(target.formula, doc, ids) : null;
    if (expression !== null) {
      const added = addField(doc, target.name, 'formula', { expression });
      doc = added.doc;
      ids[col] = added.id;
      continue;
    }
    // A formula reading a column that is not imported keeps the values the file shows.
    notes.push(`"${names[col]}" imports as values: its formula reads a column that is not imported.`);
    const added = addField(doc, target.name, 'text', importConfig('text', valuesOf(col)));
    doc = added.doc;
    ids[col] = added.id;
  }

  // Select-like columns: the distinct values become options (existing options are kept).
  ids.forEach((id, col) => {
    const field = id ? doc.fields[id] : undefined;
    if (!id || !field || !SELECT_LIKE.has(field.type)) return;
    const known = new Set((field.config.options ?? []).map((o) => o.name.trim().toLowerCase()));
    const listed = columns[col]?.hints?.options ?? [];
    const add = (raw: string) => {
      const parts = field.type === 'multiSelect' ? raw.split(/[,;]/) : [raw];
      for (const part of parts) {
        const name = part.trim();
        if (name === '' || known.has(name.toLowerCase()) || known.size >= MAX_OPTIONS) continue;
        known.add(name.toLowerCase());
        doc = addOption(doc, id, name).doc;
      }
    };
    // A dropdown's own list comes first, in its order, even for values no row uses yet.
    for (const name of listed) add(name);
    for (const row of table.rows) {
      if (known.size >= MAX_OPTIONS) break;
      add(textOf(row[col] ?? null));
    }
  });

  const read = targets.map((_, col) => {
    const field = doc.fields[ids[col] ?? ''];
    return columns[col]?.read ?? (field ? readRules(field.type, valuesOf(col)) : {});
  });
  return { doc, added: additionsOf(source, doc), ids, names, read, notes, docChanged: doc !== source };
}

/** What `next` has that `source` did not: new fields (in order) and new options of the fields that were there. */
export function additionsOf(source: BaseDoc, next: BaseDoc): DocAdditions {
  const fields = next.fieldOrder.filter((id) => !source.fields[id]).flatMap((id) => (next.fields[id] ? [next.fields[id]] : []));
  const options: Record<string, SelectOption[]> = {};
  for (const [id, field] of Object.entries(next.fields)) {
    const before = source.fields[id];
    if (!before) continue;
    const had = new Set((before.config.options ?? []).map((o) => o.id));
    const fresh = (field.config.options ?? []).filter((o) => !had.has(o.id));
    if (fresh.length > 0) options[id] = fresh;
  }
  return { fields, options };
}

/**
 * Adds what an import added to the document as it is now, instead of replacing it with the plan's snapshot, so a field
 * someone else added or renamed meanwhile stays as they left it.
 */
export function mergeAdditions(current: BaseDoc, added: DocAdditions): BaseDoc {
  let doc = current;
  for (const field of added.fields) {
    if (doc.fields[field.id]) continue;
    doc = { ...doc, fields: { ...doc.fields, [field.id]: field }, fieldOrder: [...doc.fieldOrder, field.id] };
  }
  for (const [id, options] of Object.entries(added.options)) {
    const field = doc.fields[id];
    if (!field) continue;
    const have = new Set((field.config.options ?? []).map((o) => o.id));
    const fresh = options.filter((o) => !have.has(o.id));
    if (fresh.length === 0) continue;
    doc = { ...doc, fields: { ...doc.fields, [id]: { ...field, config: { ...field.config, options: [...(field.config.options ?? []), ...fresh] } } } };
  }
  return doc;
}

/** Reads one cell into its field: the value, or null when it does not fit. */
function readCell(field: FieldDef, cell: RawCell, rules: ReadRules, link: string | undefined): { ok: true; value: CellValue } | { ok: false } {
  if (field.type === 'url' && link) return { ok: true, value: link };
  if (typeof cell === 'number' && (field.type === 'number' || field.type === 'rating' || field.type === 'progress')) return parseCellText(field, String(cell));
  if (typeof cell === 'boolean' && field.type === 'checkbox') return { ok: true, value: cell };
  const text = textOf(cell);
  if (field.type === 'number' || field.type === 'rating' || field.type === 'progress') {
    const parsed = analyzeNumberWith(text, rules.decimal);
    if (!parsed) return { ok: false };
    // A base stores 12.5 for 12.5 %: "12.5%" reads as 12.5 into any number field.
    const value = parsed.percent ? Number((parsed.value * 100).toPrecision(12)) : parsed.value;
    return parseCellText(field, String(value));
  }
  if (field.type === 'date') {
    const iso = parseDateTime(text, rules.monthFirst);
    return iso === null ? { ok: false } : { ok: true, value: iso };
  }
  return parseCellText(field, text);
}

const short = (text: string) => (text.length > 40 ? `${text.slice(0, 40)}…` : text);

/** Plans the rows `from` to `to` (exclusive) of the table. */
export function planRows(schema: PlanSchema, table: Table, from = 0, to = table.rows.length): PlannedRows {
  const { doc, ids, names, read } = schema;
  const out: PlannedRows = { rows: [], sources: [], issues: [], issueCount: 0, blankRows: 0 };
  const report = (row: number, col: number, message: string) => {
    out.issueCount += 1;
    if (out.issues.length < MAX_ISSUES) out.issues.push({ row: row + 1, column: names[col] ?? '', message });
  };
  const errors = new Map<string, string>();
  for (const e of table.errors ?? []) if (e.row >= from && e.row < to) errors.set(`${e.row}:${e.col}`, e.text);
  for (let index = from; index < Math.min(to, table.rows.length); index++) {
    const raw = table.rows[index] ?? [];
    const cells: Record<string, CellValue> = {};
    ids.forEach((id, col) => {
      const field = id ? doc.fields[id] : undefined;
      if (!id || !field || field.type === 'formula') return;
      const error = errors.get(`${index}:${col}`);
      if (error) return report(index, col, `${error} in the file`);
      const cell = raw[col] ?? null;
      const text = textOf(cell);
      if (text.trim() === '') return;
      const parsed = readCell(field, cell, read[col] ?? {}, table.links?.[col]?.[index]);
      if (!parsed.ok) {
        cells[KEPT + id] = text;
        return report(index, col, `"${short(text)}" is not a valid ${field.type === 'longText' ? 'text' : field.type}; the text is kept beside the empty cell`);
      }
      if (parsed.value !== null && parsed.value !== undefined) cells[id] = parsed.value;
    });
    if (Object.keys(cells).length === 0) out.blankRows += 1;
    else {
      out.rows.push(cells);
      out.sources.push(index);
    }
  }
  return out;
}

/** The whole plan at once: the schema and every row. */
export function buildPlan(source: BaseDoc, table: Table, targets: ColumnTarget[], columns: ColumnInfo[] = []): ImportPlan {
  const schema = planSchema(source, table, targets, columns);
  return { ...schema, ...planRows(schema, table) };
}

/** The issues as a CSV the person can download: row, column, message. */
export function issuesCsv(issues: RowIssue[], notes: string[] = []): string {
  const quote = (s: string) => `"${s.replace(/"/g, '""')}"`;
  return ['Row,Column,Problem', ...notes.map((n) => `,,${quote(n)}`), ...issues.map((i) => `${i.row},${quote(i.column)},${quote(i.message)}`)].join('\n') + '\n';
}
