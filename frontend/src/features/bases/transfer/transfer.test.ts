/**
 * @file transfer.test.ts
 * @description Tests of file parsing (CSV quotes, delimiters, encodings, JSON, XLSX round trip), type detection and the plan that maps columns to fields.
 */
import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { emptyBaseDoc, type BaseDoc } from '@/items/bases/types';
import { addField } from '../docOps';
import { sheetValue } from './exportXlsx';
import { buildPlan, issuesCsv, matchField } from './convert';
import { detectColumn, importConfig } from './detect';
import { ImportSession } from './session';
import { detectDelimiter, gridOfText, guessEncoding, headerNames, parseDelimited, parseJsonGrid, tableOf } from './tabular';
import { isoOfDate } from './workbook';

const detectType = (values: (string | number | boolean | null)[]) => detectColumn(values);

/** The workbook's bytes. */
function workbookBytes(sheets: Record<string, XLSX.WorkSheet>): ArrayBuffer {
  const book = XLSX.utils.book_new();
  for (const [name, ws] of Object.entries(sheets)) XLSX.utils.book_append_sheet(book, ws, name);
  return XLSX.write(book, { type: 'array', bookType: 'xlsx', cellDates: true }) as ArrayBuffer;
}

/** Reads a sheet of a workbook through the import session, as the worker does. */
function readSheet(bytes: ArrayBuffer, sheet: string, options: { hasHeader?: boolean; headerRow?: number } = {}) {
  const session = new ImportSession();
  session.open(bytes, 'xlsx');
  return { session, read: session.read({ sheet, hasHeader: options.hasHeader ?? true, headerRow: options.headerRow, fillMerged: true }) };
}

describe('parseDelimited', () => {
  it('reads quotes, doubled quotes and line breaks inside quotes', () => {
    const rows = parseDelimited('a,b\r\n"x, y","He said ""hi"""\n"line\nbreak",z\n', ',');
    expect(rows).toEqual([['a', 'b'], ['x, y', 'He said "hi"'], ['line\nbreak', 'z']]);
  });
  it('skips blank lines and keeps empty cells', () => {
    expect(parseDelimited('a,,c\n\n,,\n1,2,3', ',')).toEqual([['a', '', 'c'], ['', '', ''], ['1', '2', '3']]);
  });
  it('detects the delimiter', () => {
    expect(detectDelimiter('a;b;c\n1;2;3')).toBe(';');
    expect(detectDelimiter('a\tb\n1\t2')).toBe('\t');
    expect(detectDelimiter('a,b,c\n"1,5",2,3')).toBe(',');
  });
  it('strips the guard our export puts before formula-looking text', () => {
    expect(gridOfText("x\n'=SUM(A1)", ',')[1]).toEqual(['=SUM(A1)']);
  });
});

describe('guessEncoding', () => {
  it('knows UTF-8 and falls back to Windows-1252', () => {
    expect(guessEncoding(new TextEncoder().encode('café').buffer as ArrayBuffer)).toBe('utf-8');
    expect(guessEncoding(new Uint8Array([0x63, 0x61, 0x66, 0xe9]).buffer as ArrayBuffer)).toBe('windows-1252');
  });
});

describe('tables', () => {
  it('names blank and repeated headers', () => {
    expect(headerNames(['Name', '', 'name', null])).toEqual(['Name', 'Column 2', 'name 2', 'Column 4']);
  });
  it('pads short rows and treats the first row as data without a header', () => {
    const t = tableOf([['a', 'b'], ['1']], false);
    expect(t.headers).toEqual(['Column 1', 'Column 2']);
    expect(t.rows).toEqual([['a', 'b'], ['1', null]]);
    expect(tableOf([['a', 'b'], ['1']], true).rows).toEqual([['1', null]]);
  });
  it('reads JSON arrays of objects with the union of keys', () => {
    expect(parseJsonGrid('[{"a":1,"b":"x"},{"b":"y","c":true,"d":[1,2]}]')).toEqual([['a', 'b', 'c', 'd'], [1, 'x', null, null], [null, 'y', true, '1, 2']]);
    expect(() => parseJsonGrid('{"a":1}')).toThrow();
  });
});

describe('xlsx', () => {
  it('round-trips text, numbers, dates and booleans', () => {
    const sheet = XLSX.utils.aoa_to_sheet([['Name', 'Qty', 'Due', 'Done'], ['Apple', 5, new Date(2026, 2, 1), true], ['Pear', 2.5, new Date(2026, 2, 9, 14, 30), false]], { cellDates: true });
    const { read } = readSheet(workbookBytes({ Sheet1: sheet }), 'Sheet1');
    expect(read.headers).toEqual(['Name', 'Qty', 'Due', 'Done']);
    expect(read.preview).toEqual([['Apple', 5, '2026-03-01', true], ['Pear', 2.5, '2026-03-09T14:30', false]]);
  });
  it('turns a Date into an ISO date', () => {
    expect(isoOfDate(new Date(Date.UTC(2026, 0, 5)))).toBe('2026-01-05');
    expect(isoOfDate(new Date(Date.UTC(2026, 0, 5, 9, 30, 0, 400)))).toBe('2026-01-05T09:30');
  });
});

describe('detectType', () => {
  const col = (...v: (string | number | boolean | null)[]) => detectType(v).type;
  it('finds checkboxes, numbers, dates, URLs and emails', () => {
    expect(col('yes', 'no', '')).toBe('checkbox');
    expect(col(true, false)).toBe('checkbox');
    expect(col('1', '2,500', '$3.50', '')).toBe('number');
    expect(col(1, 2.5)).toBe('number');
    expect(col('2026-03-01', '2026-03-10T09:30')).toBe('date');
    expect(col('3/1/2026', '12/31/2025')).toBe('date');
    expect(col('https://a.test', 'http://b.test/x')).toBe('url');
    expect(col('a@b.co', 'c@d.org')).toBe('email');
  });
  it('does not take plain numbers or dashes for dates and numbers', () => {
    expect(col('2024', '2025')).toBe('number');
    expect(col('-', '+')).toBe('text');
  });
  it('picks select for few distinct values over many rows, else text', () => {
    const many = Array.from({ length: 60 }, (_, i) => (i % 3 === 0 ? 'Red' : i % 3 === 1 ? 'Green' : 'Blue'));
    expect(detectType(many)).toMatchObject({ type: 'select', options: ['Red', 'Green', 'Blue'] });
    expect(col('Red', 'Green', 'Red')).toBe('text');
  });
  it('picks long text for long or multi-line values', () => {
    expect(col('a\nb', 'c')).toBe('longText');
    expect(col('x'.repeat(250), 'y')).toBe('longText');
  });
  it('treats an empty column as text', () => {
    expect(col(null, '', '  ')).toBe('text');
  });
});

describe('buildPlan', () => {
  const table = {
    headers: ['Name', 'Qty', 'Status', 'Done', 'Due'],
    rows: [
      ['Apple', '5', 'Open', 'yes', '2026-03-01'],
      ['Pear', 'many', 'Closed', 'no', 'soon'],
      [null, null, null, null, null],
      ['Fig', 3, 'Open', true, '2026-04-02'],
    ] as (string | number | boolean | null)[][],
  };

  it('creates the new fields and options, converts cells and reports what did not fit', () => {
    const doc = emptyBaseDoc();
    const primary = doc.primaryField;
    const plan = buildPlan(doc, table, [
      { kind: 'field', fieldId: primary },
      { kind: 'new', name: 'Qty', type: 'number' },
      { kind: 'new', name: 'Status', type: 'select' },
      { kind: 'new', name: 'Done', type: 'checkbox' },
      { kind: 'new', name: 'Due', type: 'date' },
    ]);
    expect(plan.docChanged).toBe(true);
    expect(plan.rows).toHaveLength(3);
    expect(plan.blankRows).toBe(1);
    expect(plan.issues.map((i) => [i.row, i.column])).toEqual([[2, 'Qty'], [2, 'Due']]);
    expect(plan.issueCount).toBe(2);
    // A cell that does not fit keeps its text beside the empty cell.
    const qtyId = Object.values(plan.doc.fields).find((f) => f.name === 'Qty')?.id as string;
    expect(plan.rows[1]).toMatchObject({ [`~${qtyId}`]: 'many' });
    expect(plan.rows[1]).not.toHaveProperty(qtyId);
    const status = Object.values(plan.doc.fields).find((f) => f.name === 'Status');
    expect(status?.config.options?.map((o) => o.name)).toEqual(['Open', 'Closed']);
    const qty = Object.values(plan.doc.fields).find((f) => f.name === 'Qty');
    const done = Object.values(plan.doc.fields).find((f) => f.name === 'Done');
    expect(plan.rows[0]).toMatchObject({ [primary]: 'Apple', [qty?.id as string]: 5, [done?.id as string]: true });
    expect(plan.rows[2]).toMatchObject({ [qty?.id as string]: 3, [done?.id as string]: true });
    expect(issuesCsv(plan.issues)).toContain('2,"Qty","""many"" is not a valid number');
  });

  it('maps into existing fields, adds missing options, and skips columns', () => {
    const base = addField(emptyBaseDoc(), 'Status', 'select');
    const plan = buildPlan(base.doc, table, [{ kind: 'field', fieldId: base.doc.primaryField }, { kind: 'skip' }, { kind: 'field', fieldId: base.id }, { kind: 'skip' }, { kind: 'skip' }]);
    expect(plan.issues).toEqual([]);
    expect(plan.rows[0]).toHaveProperty(base.id);
    expect(plan.doc.fields[base.id]?.config.options).toHaveLength(2);
    expect(Object.keys(plan.rows[0] ?? {})).toHaveLength(2);
  });

  it('leaves the document alone when nothing is added, and ignores a field mapped twice', () => {
    const doc: BaseDoc = emptyBaseDoc();
    const plan = buildPlan(doc, { headers: ['A', 'B'], rows: [['x', 'y']] }, [{ kind: 'field', fieldId: doc.primaryField }, { kind: 'field', fieldId: doc.primaryField }]);
    expect(plan.docChanged).toBe(false);
    expect(plan.rows).toEqual([{ [doc.primaryField]: 'x' }]);
  });

  it('matches headers to existing fields by name', () => {
    const base = addField(emptyBaseDoc(), 'Due date', 'date');
    expect(matchField(base.doc, ' due DATE ')?.id).toBe(base.id);
    expect(matchField(base.doc, 'nothing')).toBeUndefined();
  });
});

describe('a 100,000-row CSV', () => {
  it('parses, detects types and builds the plan on the main thread in a few seconds', () => {
    const lines = ['Name,Qty,Due,Done,Status'];
    for (let i = 0; i < 100_000; i++) lines.push(`Row ${i},${i % 997},2026-0${1 + (i % 9)}-1${i % 9},${i % 2 === 0 ? 'yes' : 'no'},${['Open', 'Closed', 'Hold'][i % 3]}`);
    const started = performance.now();
    const text = lines.join('\n');
    const table = tableOf(gridOfText(text, detectDelimiter(text)), true);
    expect(table.rows).toHaveLength(100_000);
    const doc = emptyBaseDoc();
    const targets = table.headers.map((h, col) =>
      col === 0 ? ({ kind: 'field', fieldId: doc.primaryField } as const) : ({ kind: 'new', name: h, type: detectType(table.rows.slice(0, 5000).map((r) => r[col] ?? null)).type } as const),
    );
    expect(targets.slice(1).map((t) => t.kind === 'new' && t.type)).toEqual(['number', 'date', 'checkbox', 'select']);
    const plan = buildPlan(doc, table, targets);
    expect(plan.rows).toHaveLength(100_000);
    expect(plan.issueCount).toBe(0);
    expect(performance.now() - started).toBeLessThan(10_000);
  });
});

describe('import keeps formats', () => {
  it('detects percent and currency text as numbers, and a percent column as a percent field', () => {
    expect(detectType(['12.5%', '3%']).type).toBe('number');
    expect(detectType(['5 €', '-$5']).type).toBe('number');
    expect(importConfig('number', ['12.5%', '3%'])).toEqual({ format: 'percent' });
    expect(importConfig('number', [1, 2])).toEqual({ format: 'number' });
  });
  it('shows the time of a date column that has one', () => {
    expect(importConfig('date', ['2026-03-01T10:30', '2026-03-02'])).toEqual({ time: true });
    expect(importConfig('date', ['2026-03-01'])).not.toHaveProperty('time');
  });
  it('reads a percent-formatted workbook cell as its percent', () => {
    const ws = XLSX.utils.aoa_to_sheet([['Rate'], [0.125]]);
    const cell = ws['A2'] as { z?: string };
    cell.z = '0.0%';
    const { read } = readSheet(workbookBytes({ S: ws }), 'S');
    expect(read.preview[0]).toEqual(['12.5%']);
    expect(read.columns[0]?.hints.number).toEqual({ style: 'percent', decimals: 1 });
  });
});

describe('sheetValue dates', () => {
  const due = { id: 'f_due', name: 'Due', type: 'date' as const, config: {} };
  it('keeps a single date as a date and writes a range as its text', () => {
    expect(sheetValue(due, '2026-03-01')).toEqual(new Date(2026, 2, 1));
    const text = sheetValue(due, { start: '2026-03-01', end: '2026-03-05' });
    expect(typeof text).toBe('string');
    expect(text).toContain('–');
  });
});
