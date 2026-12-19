/**
 * @file xlsxBuild.test.ts
 * @description Tests of the XLSX export's workbook: number formats (currency, percent as a fraction), dates with and without time, hyperlinks, widths, the autofilter, the bold frozen header, and long cells cut to Excel's limit with a note.
 */
import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import type { FieldDef } from '@/items/bases/types';
import { sheetValue } from './exportXlsx';
import { buildWorkbook, formatCodeOf } from './xlsxBuild';

const field = (id: string, type: FieldDef['type'], config: FieldDef['config'] = {}): FieldDef => ({ id, name: id, type, config });

describe('number formats', () => {
  it('writes currency, percent, decimals and dates as Excel format codes', () => {
    expect(formatCodeOf(field('a', 'number', { format: 'currency', currency: 'EUR' }))).toBe('"€"#,##0.00');
    expect(formatCodeOf(field('a', 'number', { format: 'currency', currency: 'CHF', decimals: 0 }))).toBe('[$CHF] #,##0');
    expect(formatCodeOf(field('a', 'number', { format: 'percent', decimals: 1 }))).toBe('0.0%');
    expect(formatCodeOf(field('a', 'number', { format: 'number', decimals: 3 }))).toBe('#,##0.000');
    expect(formatCodeOf(field('a', 'number', { format: 'number' }))).toBeUndefined();
    expect(formatCodeOf(field('a', 'date', { time: true }))).toBe('yyyy-mm-dd hh:mm');
    expect(formatCodeOf(field('a', 'date'))).toBe('yyyy-mm-dd');
  });
});

describe('buildWorkbook', () => {
  it('looks like a spreadsheet', () => {
    const fields = [field('Name', 'text'), field('Price', 'number', { format: 'currency', currency: 'EUR' }), field('Share', 'number', { format: 'percent', decimals: 1 }), field('When', 'date', { time: true }), field('Site', 'url')];
    const rows = [['Apple', 3.5, 12.5, sheetValue(fields[3] as FieldDef, '2026-03-09T14:30'), 'https://a.test/']];
    const built = buildWorkbook('My view', fields, rows, [140, undefined]);
    expect(built.notes).toEqual([]);
    const book = XLSX.read(built.bytes, { type: 'array', cellNF: true, cellDates: true, bookFiles: true });
    const ws = book.Sheets['My view'] as XLSX.WorkSheet;
    expect(ws['B2']).toMatchObject({ v: 3.5, z: '"€"#,##0.00' });
    expect(ws['C2']).toMatchObject({ v: 0.125, z: '0.0%' });
    expect((ws['D2'] as XLSX.CellObject).z).toBe('yyyy-mm-dd hh:mm');
    expect((ws['E2'] as XLSX.CellObject).l?.Target).toBe('https://a.test/');
    expect(ws['!autofilter']).toEqual({ ref: 'A1:E2' });
    const files = (book as unknown as { files: Record<string, { content: Uint8Array }> }).files;
    const sheetXml = new TextDecoder().decode(files['xl/worksheets/sheet1.xml']?.content);
    const stylesXml = new TextDecoder().decode(files['xl/styles.xml']?.content);
    expect(sheetXml).toContain('state="frozen"');
    expect(sheetXml).toMatch(/<cols><col min="1" max="1" width="20/);
    expect(sheetXml).toMatch(/<c r="A1" s="\d+"/);
    expect(stylesXml).toContain('<b/>');
  });

  it('cuts cells longer than Excel holds and says so', () => {
    const built = buildWorkbook('S', [field('Text', 'longText')], [['x'.repeat(40_000)]]);
    expect(built.notes[0]).toMatch(/1 cell was cut to 32,767 characters/);
    const ws = XLSX.read(built.bytes, { type: 'array' }).Sheets['S'] as XLSX.WorkSheet;
    expect(String((ws['A2'] as XLSX.CellObject).v)).toHaveLength(32_767);
  });
});
