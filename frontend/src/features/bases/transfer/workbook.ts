/**
 * @file workbook.ts
 * @description Reads XLSX, XLS and ODS workbooks with SheetJS: the sheet names alone first, then only the chosen sheets (dense), a preview of the first rows, and a sheet as a grid of cells with what the workbook says besides the values: number formats (currency, percent, decimals, dates with a time, times of day), hyperlinks, error cells, formulas, merged cells and hidden rows.
 * Used by: the import session (in the worker). SheetJS is a separate chunk that only the worker and the export load.
 *
 * Dates become ISO text (a time-only cell becomes "14:30" text); a percent-formatted 0.125 becomes "12.5%" text so the
 * column reads as a percent; a serial date in a General cell stays a number (no guessing). Error cells (#N/A, #REF!) are
 * empty and listed, so the report can name them.
 */
import * as XLSX from 'xlsx';
import type { CellObject, WorkSheet } from 'xlsx';
import { readWorkbookFormat } from '@/lib/table/columnReading';
import type { ColumnHints } from './detect';
import type { CellError, RawCell } from './tabular';

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * A workbook date as an ISO date, or a datetime when it has a time of day. SheetJS gives a cell's date with the
 * workbook's wall-clock time in the UTC fields (a workbook has no time zone), so those are read.
 */
export function isoOfDate(date: Date): string {
  // The serial number carries a small rounding error: round to the minute first.
  const rounded = new Date(Math.round(date.getTime() / 60000) * 60000);
  const day = `${rounded.getUTCFullYear()}-${pad(rounded.getUTCMonth() + 1)}-${pad(rounded.getUTCDate())}`;
  return rounded.getUTCHours() === 0 && rounded.getUTCMinutes() === 0 ? day : `${day}T${pad(rounded.getUTCHours())}:${pad(rounded.getUTCMinutes())}`;
}

/** The names of the sheets, without reading any cell. */
export function workbookSheets(bytes: ArrayBuffer): string[] {
  return XLSX.read(bytes, { type: 'array', bookSheets: true }).SheetNames;
}

export interface ReadSheetOptions {
  /** Read only this many rows (a preview). */
  rows?: number;
  /** Keep the formulas of the cells. */
  formulas?: boolean;
}

/** Reads the named sheets of a workbook (dense), and how many rows the first one has in all. */
export function readSheets(bytes: ArrayBuffer, names: string[], options: ReadSheetOptions = {}): { sheets: Record<string, WorkSheet>; totalRows: number } {
  const book = XLSX.read(bytes, { type: 'array', sheets: names, dense: true, cellDates: true, cellNF: true, cellStyles: true, cellFormula: options.formulas === true, ...(options.rows ? { sheetRows: options.rows } : {}) });
  const first = book.Sheets[names[0] ?? ''];
  const ref = (first?.['!fullref'] as string | undefined) ?? first?.['!ref'];
  const totalRows = ref ? XLSX.utils.decode_range(ref).e.r + 1 : 0;
  return { sheets: book.Sheets, totalRows };
}

export interface SheetGrid {
  /** Cells by row and column, from the top-left of the sheet's used range. */
  grid: RawCell[][];
  /** The sheet row (0-based) and column of grid[0][0]. */
  firstRow: number;
  firstCol: number;
  /** Hyperlink targets by column and grid row. */
  links: Record<number, Record<number, string>>;
  /** Error cells by grid row and column. */
  errors: CellError[];
  /** The A1 formula of each formula cell, by column and grid row. */
  formulas: Record<number, Record<number, string>>;
  /** What the workbook says about each column (number formats, times, hyperlinks). */
  hints: ColumnHints[];
  /** Grid rows the sheet hides. */
  hidden: number[];
  /** Merged areas, and whether they were filled. */
  merges: number;
}

/** A time-only cell (a Date on 1899-12-30, or a fraction of a day) as "14:30" or "14:30:15". */
function timeText(cell: CellObject): string {
  let seconds: number;
  if (cell.v instanceof Date) seconds = Math.round((cell.v.getTime() % 86_400_000 + 86_400_000) % 86_400_000 / 1000);
  else if (typeof cell.v === 'number') seconds = Math.round((cell.v % 1) * 86400);
  else return cell.w ?? '';
  const h = Math.floor(seconds / 3600) % 24;
  const m = Math.floor(seconds / 60) % 60;
  const s = seconds % 60;
  return s === 0 ? `${pad(h)}:${pad(m)}` : `${pad(h)}:${pad(m)}:${pad(s)}`;
}

interface ColumnTally {
  numbers: number;
  formats: Map<string, number>;
  time: boolean;
  links: number;
}

/** Turns a dense sheet into a grid with what the workbook says about it. `fillMerged` copies a merged cell's value into the whole area. */
export function sheetGrid(ws: WorkSheet, fillMerged = true): SheetGrid {
  const ref = ws['!ref'];
  const range = ref ? XLSX.utils.decode_range(ref) : { s: { r: 0, c: 0 }, e: { r: -1, c: -1 } };
  const data = (ws['!data'] as CellObject[][] | undefined) ?? [];
  const width = range.e.c - range.s.c + 1;
  const out: SheetGrid = { grid: [], firstRow: range.s.r, firstCol: range.s.c, links: {}, errors: [], formulas: {}, hints: [], hidden: [], merges: 0 };
  const tallies: ColumnTally[] = Array.from({ length: Math.max(0, width) }, () => ({ numbers: 0, formats: new Map(), time: false, links: 0 }));
  for (let r = range.s.r; r <= range.e.r; r++) {
    const source = data[r] ?? [];
    const row: RawCell[] = new Array<RawCell>(width).fill(null);
    const g = r - range.s.r;
    for (let c = range.s.c; c <= range.e.c; c++) {
      const cell = source[c];
      if (!cell) continue;
      const col = c - range.s.c;
      const tally = tallies[col] as ColumnTally;
      if (cell.f) (out.formulas[col] ??= {})[g] = cell.f;
      if (cell.l?.Target) {
        (out.links[col] ??= {})[g] = cell.l.Target;
        tally.links += 1;
      }
      const format = readWorkbookFormat(typeof cell.z === 'string' ? cell.z : undefined);
      if (cell.t === 'e') {
        out.errors.push({ row: g, col, text: cell.w ?? '#ERROR' });
        continue;
      }
      if (format.kind === 'time' && (cell.t === 'd' || cell.t === 'n')) {
        row[col] = timeText(cell);
        continue;
      }
      if (cell.v instanceof Date) {
        row[col] = isoOfDate(cell.v);
        if (format.kind === 'date' && format.time) tally.time = true;
        continue;
      }
      if (cell.t === 'n' && typeof cell.v === 'number') {
        tally.numbers += 1;
        if (format.kind === 'number') {
          const key = JSON.stringify(format.format);
          tally.formats.set(key, (tally.formats.get(key) ?? 0) + 1);
          // A base stores 12.5 for 12.5 %: the text makes the column a percent and reads back as 12.5.
          if (format.format.style === 'percent') {
            row[col] = `${Number((cell.v * 100).toPrecision(12))}%`;
            continue;
          }
        }
        row[col] = cell.v;
        continue;
      }
      if (typeof cell.v === 'string' || typeof cell.v === 'boolean') row[col] = cell.v;
    }
    out.grid.push(row);
  }
  for (const merge of ws['!merges'] ?? []) {
    out.merges += 1;
    if (!fillMerged) continue;
    const value = out.grid[merge.s.r - range.s.r]?.[merge.s.c - range.s.c] ?? null;
    for (let r = merge.s.r; r <= merge.e.r; r++) {
      for (let c = merge.s.c; c <= merge.e.c; c++) {
        const row = out.grid[r - range.s.r];
        if (row && c - range.s.c < row.length) row[c - range.s.c] = value;
      }
    }
  }
  (ws['!rows'] ?? []).forEach((info, r) => {
    if (info?.hidden && r >= range.s.r && r <= range.e.r) out.hidden.push(r - range.s.r);
  });
  out.hints = tallies.map((t) => {
    const hints: ColumnHints = {};
    let best: [string, number] | undefined;
    for (const entry of t.formats) if (!best || entry[1] > best[1]) best = entry;
    if (best && best[1] * 2 >= t.numbers) hints.number = JSON.parse(best[0]) as ColumnHints['number'];
    if (t.time) hints.time = true;
    if (t.links > 0) hints.links = t.links;
    return hints;
  });
  return out;
}
