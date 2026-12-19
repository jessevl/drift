/**
 * @file xlsxBuild.ts
 * @description Builds an XLSX workbook that looks like a spreadsheet from fields and rows: number formats (currency with its symbol, percent written as a fraction, decimals), dates as dates (with the time when the field shows one), column widths, a bold header row that stays in place, an autofilter, hyperlinks for URL and email cells, and Excel's limits (1,048,576 rows, 32,767 characters a cell) kept with a note. SheetJS Community writes the cells; the bold, frozen header is added to the workbook's XML afterwards with the zip reader SheetJS bundles.
 * Used by: the XLSX export (exportXlsx.ts), tests.
 */
import * as XLSX from 'xlsx';
import type { CellObject, WorkSheet } from 'xlsx';
import type { FieldDef } from '@/items/bases/types';
import { XLSX_MAX_CELL, XLSX_MAX_ROWS } from './xlsxLimits';


export type SheetValue = string | number | boolean | Date | null;

const SYMBOLS: Record<string, string> = { EUR: '€', USD: '$', GBP: '£', JPY: '¥', INR: '₹', RUB: '₽', KRW: '₩', TRY: '₺', ILS: '₪' };

const fraction = (decimals: number | undefined, fallback: number) => {
  const d = Math.max(0, Math.min(10, decimals ?? fallback));
  return d > 0 ? `.${'0'.repeat(d)}` : '';
};

/** The number format code a field's cells get, or undefined for General. */
export function formatCodeOf(field: FieldDef): string | undefined {
  const config = field.config;
  const decimals = typeof config.decimals === 'number' ? config.decimals : undefined;
  switch (field.type) {
    case 'number':
      if (config.format === 'percent') return `0${fraction(decimals, 2)}%`;
      if (config.format === 'currency') {
        const code = typeof config.currency === 'string' ? config.currency : 'USD';
        const symbol = SYMBOLS[code];
        return `${symbol ? `"${symbol}"` : `[$${code}] `}#,##0${fraction(decimals, 2)}`;
      }
      return decimals === undefined ? undefined : `#,##0${fraction(decimals, 0)}`;
    case 'progress':
      return '0%';
    case 'date':
      return config.time === true ? 'yyyy-mm-dd hh:mm' : 'yyyy-mm-dd';
    case 'createdTime':
    case 'lastEditedTime':
      return 'yyyy-mm-dd hh:mm';
    default:
      return undefined;
  }
}

/** A column's width in characters: the view's width in pixels, else a width that suits the type. */
export function columnWidth(field: FieldDef, pixels: number | undefined): number {
  if (pixels) return Math.max(6, Math.round(pixels / 7));
  return field.type === 'longText' ? 40 : field.type === 'checkbox' ? 8 : field.type === 'date' ? 14 : 18;
}

export interface BuiltWorkbook {
  bytes: Uint8Array;
  notes: string[];
}

/** Builds the workbook of one sheet. `rows` holds natural values (what `sheetValue` gives); `widths` are in pixels. */
export function buildWorkbook(sheetName: string, fields: FieldDef[], rows: SheetValue[][], widths: (number | undefined)[] = []): BuiltWorkbook {
  const notes: string[] = [];
  const kept = rows.length > XLSX_MAX_ROWS - 1 ? rows.slice(0, XLSX_MAX_ROWS - 1) : rows;
  if (kept.length < rows.length) notes.push(`${(rows.length - kept.length).toLocaleString()} rows did not fit in a sheet (Excel holds 1,048,576) and were left out; export CSV for all of them.`);
  let cut = 0;
  const data: SheetValue[][] = [fields.map((f) => f.name)];
  for (const row of kept) {
    data.push(row.map((v) => {
      if (typeof v === 'string' && v.length > XLSX_MAX_CELL) {
        cut += 1;
        return v.slice(0, XLSX_MAX_CELL);
      }
      return v;
    }));
  }
  if (cut > 0) notes.push(`${cut.toLocaleString()} ${cut === 1 ? 'cell was' : 'cells were'} cut to 32,767 characters, the most a cell of Excel holds.`);

  const ws: WorkSheet = XLSX.utils.aoa_to_sheet(data, { cellDates: true });
  fields.forEach((field, c) => {
    const code = formatCodeOf(field);
    const link = field.type === 'url' ? (v: string) => v : field.type === 'email' ? (v: string) => `mailto:${v}` : null;
    if (!code && !link) return;
    for (let r = 1; r < data.length; r++) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })] as CellObject | undefined;
      if (!cell) continue;
      if (code && (cell.t === 'n' || cell.t === 'd')) {
        cell.z = code;
        // A base stores 12.5 for 12.5 %; a spreadsheet stores 0.125 and shows it with the percent format.
        if (typeof cell.v === 'number' && ((field.type === 'number' && field.config.format === 'percent') || field.type === 'progress')) cell.v = cell.v / 100;
      }
      if (link && cell.t === 's' && typeof cell.v === 'string' && cell.v !== '' && !/^javascript:/i.test(cell.v)) cell.l = { Target: link(cell.v) };
    }
  });
  ws['!cols'] = fields.map((f, i) => ({ wch: columnWidth(f, widths[i]) }));
  if (fields.length > 0) ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.max(0, data.length - 1), c: fields.length - 1 } }) };
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, ws, sheetName.slice(0, 31).replace(/[\\/?*[\]:]/g, ' ') || 'Sheet1');
  const written = XLSX.write(book, { type: 'array', bookType: 'xlsx', cellDates: true }) as ArrayBuffer;
  return { bytes: styleHeader(new Uint8Array(written), fields.length), notes };
}

/** Makes the first row bold and keeps it in place while the sheet scrolls (SheetJS Community writes neither). */
export function styleHeader(bytes: Uint8Array, columns: number): Uint8Array {
  if (columns === 0) return bytes;
  const zip = XLSX.CFB.read(bytes, { type: 'array' });
  const styles = XLSX.CFB.find(zip, '/xl/styles.xml');
  const sheet = XLSX.CFB.find(zip, '/xl/worksheets/sheet1.xml');
  if (!styles?.content || !sheet?.content) return bytes;
  const decode = (b: unknown) => new TextDecoder().decode(b as Uint8Array);
  let css = decode(styles.content);
  const fonts = /<fonts count="(\d+)"/.exec(css);
  const xfs = /<cellXfs count="(\d+)"/.exec(css);
  if (!fonts || !xfs) return bytes;
  const font = Number(fonts[1]);
  const xf = Number(xfs[1]);
  css = css
    .replace(/<fonts count="\d+"/, `<fonts count="${font + 1}"`)
    .replace('</fonts>', '<font><b/><sz val="12"/><color theme="1"/><name val="Calibri"/><family val="2"/><scheme val="minor"/></font></fonts>')
    .replace(/<cellXfs count="\d+"/, `<cellXfs count="${xf + 1}"`)
    .replace('</cellXfs>', `<xf numFmtId="0" fontId="${font}" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>`);
  let xml = decode(sheet.content);
  xml = xml.replace(/(<row r="1"[^>]*>)([\s\S]*?)(<\/row>)/, (_, open: string, cells: string, close: string) => `${open}${cells.replace(/<c r="([A-Z]+1)"(?![^>]*\ss=)/g, `<c r="$1" s="${xf}"`)}${close}`);
  const pane = '<sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView>';
  xml = /<sheetView workbookViewId="0"\/>/.test(xml) ? xml.replace('<sheetView workbookViewId="0"/>', pane) : xml.replace(/<sheetData/, `<sheetViews>${pane}</sheetViews><sheetData`);
  styles.content = new TextEncoder().encode(css);
  sheet.content = new TextEncoder().encode(xml);
  const out = XLSX.CFB.write(zip, { fileType: 'zip', type: 'array' }) as ArrayBuffer | Uint8Array;
  return out instanceof Uint8Array ? out : new Uint8Array(out);
}
