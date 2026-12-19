/**
 * @file workbookImport.test.ts
 * @description Tests of reading workbooks through the import session: number formats as field formats, times of day, serial dates in General cells, the header row, merged cells, error cells, hyperlinks, hidden rows, empty columns, translated formulas, list validations, Excel Tables and links between sheets.
 */
import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { emptyBaseDoc } from '@/items/bases/types';
import { importConfig } from './detect';
import { createImportClient } from './importClient';
import { ImportSession } from './session';
import { initialTargets } from './wizardModel';

function bytesOf(sheets: Record<string, XLSX.WorkSheet>): ArrayBuffer {
  const book = XLSX.utils.book_new();
  for (const [name, ws] of Object.entries(sheets)) XLSX.utils.book_append_sheet(book, ws, name);
  return XLSX.write(book, { type: 'array', bookType: 'xlsx', cellDates: true }) as ArrayBuffer;
}

function session(bytes: ArrayBuffer): ImportSession {
  const s = new ImportSession();
  s.open(bytes, 'xlsx');
  return s;
}

const read = (s: ImportSession, sheet: string, extra: { headerRow?: number; fillMerged?: boolean; table?: string } = {}) => s.read({ sheet, hasHeader: true, fillMerged: extra.fillMerged ?? true, headerRow: extra.headerRow, table: extra.table });

/** Rewrites one file of an XLSX zip (to add what SheetJS does not write: validations, tables). */
function patchZip(bytes: ArrayBuffer, edits: Record<string, (xml: string) => string>, add: Record<string, string> = {}): ArrayBuffer {
  const zip = XLSX.CFB.read(new Uint8Array(bytes), { type: 'array' });
  for (const [path, edit] of Object.entries(edits)) {
    const entry = XLSX.CFB.find(zip, `/${path}`);
    if (!entry) throw new Error(`no ${path}`);
    entry.content = new TextEncoder().encode(edit(new TextDecoder().decode(entry.content as Uint8Array)));
  }
  for (const [path, xml] of Object.entries(add)) XLSX.CFB.utils.cfb_add(zip, `/${path}`, new TextEncoder().encode(xml));
  const out = XLSX.CFB.write(zip, { fileType: 'zip', type: 'array' }) as ArrayBuffer | Uint8Array;
  return out instanceof Uint8Array ? (out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer) : out;
}

describe('workbook formats', () => {
  it('keeps currency, decimals and time, turns time-only cells into text and leaves General serials as numbers', () => {
    const ws = XLSX.utils.aoa_to_sheet([['Name', 'Price', 'Start', 'At', 'Serial'], ['A', 12.5, new Date(2026, 0, 2, 9, 30), 0.6041666, 45000], ['B', 3, new Date(2026, 0, 3, 14, 0), 0.25, 45001]], { cellDates: true });
    (ws['B2'] as XLSX.CellObject).z = '"€"#,##0.00';
    (ws['B3'] as XLSX.CellObject).z = '"€"#,##0.00';
    (ws['C2'] as XLSX.CellObject).z = 'dd/mm/yyyy hh:mm';
    (ws['C3'] as XLSX.CellObject).z = 'dd/mm/yyyy hh:mm';
    (ws['D2'] as XLSX.CellObject).z = 'h:mm';
    (ws['D3'] as XLSX.CellObject).z = 'h:mm';
    const r = read(session(bytesOf({ S: ws })), 'S');
    const [, price, start, at, serial] = r.columns;
    expect(price?.detected.type).toBe('number');
    expect(importConfig('number', [12.5, 3], price?.hints)).toEqual({ format: 'currency', currency: 'EUR', decimals: 2 });
    expect(start?.detected.type).toBe('date');
    expect(importConfig('date', ['2026-01-02T09:30'], start?.hints)).toEqual({ time: true });
    expect(r.preview.map((row) => row[3])).toEqual(['14:30', '06:00']);
    expect(at?.detected.type).toBe('text');
    expect(serial?.detected.type).toBe('number');
    expect(r.preview[0]?.[4]).toBe(45000);
  });
});

describe('messy sheets', () => {
  it('finds the header below a title, fills merged cells, lists error cells, notes hidden rows and skips empty columns', () => {
    const ws = XLSX.utils.aoa_to_sheet([['Budget 2026'], [], ['Team', 'Item', 'Cost', 'Empty'], ['Ops', 'Desk', 100, null], [null, 'Chair', 50, null], ['Dev', 'Laptop', 900, null]]);
    ws['!merges'] = [{ s: { r: 3, c: 0 }, e: { r: 4, c: 0 } }];
    ws['C5'] = { t: 'e', v: 42, w: '#N/A' };
    ws['!rows'] = [];
    ws['!rows'][5] = { hidden: true };
    const s = session(bytesOf({ S: ws }));
    const r = read(s, 'S');
    expect(r.headerRow).toBe(2);
    expect(r.headers).toEqual(['Team', 'Item', 'Cost', 'Empty']);
    expect(r.preview.map((row) => row[0])).toEqual(['Ops', 'Ops', 'Dev']);
    expect(r.rows).toBe(3);
    expect(r.notes.join(' ')).toMatch(/1 row is hidden/);
    expect(r.notes.join(' ')).toMatch(/1 cell holds an error/);
    expect(r.columns[3]?.empty).toBe(true);
    expect(initialTargets(emptyBaseDoc(), r.columns, true)[3]).toEqual({ kind: 'skip' });
    // The error cell becomes an issue, not a silent empty cell.
    const doc = emptyBaseDoc();
    s.plan('S', doc, [{ kind: 'field', fieldId: doc.primaryField }, { kind: 'skip' }, { kind: 'new', name: 'Cost', type: 'number' }, { kind: 'skip' }]);
    const rows = s.rows('S', 0, 100);
    expect(rows.issues).toEqual([{ row: 2, column: 'Cost', message: '#N/A in the file' }]);
    // Unfilled, the merged area keeps its one value.
    expect(read(s, 'S', { fillMerged: false }).preview.map((row) => row[0])).toEqual(['Ops', null, 'Dev']);
    // The header row can be chosen.
    expect(read(s, 'S', { headerRow: 0 }).headers[0]).toBe('Budget 2026');
  });

  it('offers a URL field for a column of hyperlinks and imports their targets', () => {
    const ws = XLSX.utils.aoa_to_sheet([['Name', 'Site'], ['A', 'Acme'], ['B', 'Beta']]);
    (ws['B2'] as XLSX.CellObject).l = { Target: 'https://acme.test/' };
    (ws['B3'] as XLSX.CellObject).l = { Target: 'https://beta.test/' };
    const s = session(bytesOf({ S: ws }));
    const r = read(s, 'S');
    expect(r.columns[1]?.detected.type).toBe('url');
    const doc = emptyBaseDoc();
    const schema = s.plan('S', doc, initialTargets(doc, r.columns, true));
    const site = schema.ids[1] as string;
    expect(s.rows('S', 0, 10).rows.map((row) => row[site])).toEqual(['https://acme.test/', 'https://beta.test/']);
  });
});

describe('formulas', () => {
  it('makes a same-row formula column a formula field and notes a running total', () => {
    const ws = XLSX.utils.aoa_to_sheet([['Item', 'Qty', 'Price', 'Total', 'Running'], ['A', 2, 3, 6, 6], ['B', 4, 5, 20, 26]]);
    ws['D2'] = { t: 'n', v: 6, f: 'B2*C2' };
    ws['D3'] = { t: 'n', v: 20, f: 'B3*C3' };
    ws['E2'] = { t: 'n', v: 6, f: 'D2' };
    ws['E3'] = { t: 'n', v: 26, f: 'E2+D3' };
    const s = session(bytesOf({ S: ws }));
    const r = read(s, 'S');
    expect(r.columns[3]?.formula).toEqual({ kind: 'formula', formula: '({#1} * {#2})' });
    expect(r.notes).toContain('"Running" imports as values: its formula differs from row to row.');
    const doc = emptyBaseDoc();
    const targets = initialTargets(doc, r.columns, true);
    expect(targets[3]).toMatchObject({ kind: 'new', type: 'formula' });
    const schema = s.plan('S', doc, targets);
    const total = schema.doc.fields[schema.ids[3] as string];
    expect(total).toMatchObject({ type: 'formula', config: { expression: '({Qty} * {Price})' } });
    expect(Object.keys(s.rows('S', 0, 10).rows[0] ?? {})).not.toContain(total?.id);
    // A formula reading a column that is skipped keeps the values.
    const skipped = s.plan('S', doc, targets.map((t, i) => (i === 2 ? { kind: 'skip' } : t)));
    expect(skipped.doc.fields[skipped.ids[3] as string]?.type).toBe('text');
    expect(skipped.notes[0]).toMatch(/reads a column that is not imported/);
  });
});

describe('dropdowns and Excel Tables', () => {
  it('reads list validations as select options and offers each Excel Table', () => {
    const ws = XLSX.utils.aoa_to_sheet([['Note'], ['Name', 'Status', 'Kind'], ['A', 'Open', 'x'], ['B', 'Closed', 'y'], [], ['Lists'], ['x'], ['y'], ['z']]);
    const bytes = patchZip(
      bytesOf({ S: ws }),
      {
        'xl/worksheets/sheet1.xml': (xml) =>
          xml.replace('</sheetData>', '</sheetData><dataValidations count="2"><dataValidation type="list" sqref="B3:B100"><formula1>&quot;Open,Closed,Pending&quot;</formula1></dataValidation><dataValidation type="list" sqref="C3:C100"><formula1>$A$7:$A$9</formula1></dataValidation></dataValidations>').replace('</worksheet>', '<tableParts count="1"><tablePart r:id="rIdT1"/></tableParts></worksheet>'),
      },
      {
        'xl/worksheets/_rels/sheet1.xml.rels': '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdT1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/table" Target="../tables/table1.xml"/></Relationships>',
        'xl/tables/table1.xml': '<?xml version="1.0"?><table xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" id="1" name="Table1" displayName="Orders" ref="A2:C4"/>',
      },
    );
    const s = session(bytes);
    const r = read(s, 'S');
    expect(r.tables).toEqual([{ name: 'Orders', ref: 'A2:C4', header: true }]);
    const t = read(s, 'S', { table: 'Orders' });
    expect(t.headers).toEqual(['Name', 'Status', 'Kind']);
    expect(t.rows).toBe(2);
    expect(t.columns[1]?.detected).toMatchObject({ type: 'select', options: ['Open', 'Closed', 'Pending'] });
    expect(t.columns[2]?.hints.options).toEqual(['x', 'y', 'z']);
    const doc = emptyBaseDoc();
    const schema = s.plan('S', doc, initialTargets(doc, t.columns, true));
    expect(schema.doc.fields[schema.ids[1] as string]?.config.options?.map((o) => o.name)).toEqual(['Open', 'Closed', 'Pending']);
  });
});

describe('linked sheets', () => {
  it('links a column of keys and a lookup formula to the other sheet', () => {
    const clients = XLSX.utils.aoa_to_sheet([['Client', 'City'], ['Acme', 'Oslo'], ['Beta', 'Rome'], ['Cato', 'Lima']]);
    const orders = XLSX.utils.aoa_to_sheet([['Order', 'Client', 'City', 'Qty'], ['O1', 'Acme', 'Oslo', 1], ['O2', 'beta', 'Rome', 2], ['O3', 'Acme', 'Oslo', 3]]);
    for (const r of [2, 3, 4]) orders[`C${r}`] = { t: 's', v: 'x', f: `VLOOKUP(B${r},Clients!A:B,2,FALSE)` };
    const s = session(bytesOf({ Clients: clients, Orders: orders }));
    read(s, 'Clients');
    read(s, 'Orders');
    const links = s.links(['Clients', 'Orders']);
    expect(links).toEqual([{ id: 'Orders:1>Clients', from: 'Orders', col: 1, to: 'Clients', keyCol: 0, share: 1, reason: 'formula', lookups: [{ col: 2, valueCol: 1 }] }]);
    expect(s.columnText('Orders', 1)).toEqual(['Acme', 'beta', 'Acme']);
  });
});

describe('the import client', () => {
  it('runs the session in this thread where workers do not exist', async () => {
    const client = createImportClient();
    const opened = await client.call('open', [new TextEncoder().encode('a;b\n1;2\n3;4').buffer as ArrayBuffer, 'text']);
    expect(opened.delimiter).toBe(';');
    const r = await client.call('read', [{ hasHeader: true, fillMerged: false, delimiter: ';', encoding: 'utf-8' }]);
    expect(r.headers).toEqual(['a', 'b']);
    expect(r.rows).toBe(2);
    client.close();
  });
});
