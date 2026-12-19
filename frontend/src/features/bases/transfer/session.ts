/**
 * @file session.ts
 * @description One import, as the worker holds it: the file's bytes, the sheets read so far (as profiled tables), the plan of each, and the planned rows handed out chunk by chunk. Opening a workbook reads only its sheet names; a sheet is read on its own, first as a preview of its first rows, then whole.
 * Used by: the import worker (parse.worker.ts), and the import client when no worker is available (tests).
 *
 * Nothing here touches the DOM or the network, so the same code runs in a worker and on the main thread. The main
 * thread only ever holds a preview, the column profiles and one chunk of planned rows (XLSX stays in the browser,
 * off the main thread).
 */
import type { WorkSheet } from 'xlsx';
import type { BaseDoc } from '@/items/bases/types';
import { planRows, planSchema, type ColumnTarget, type PlanSchema, type PlannedRows } from './convert';
import { textOf } from './detect';
import { proposeLinks, type LinkProposal } from './linked';
import { cropGrid, plainGrid, profileTable, type ColumnProfile, type ProfiledTable } from './sheetTable';
import { decodeBytes, detectDelimiter, gridOfText, guessEncoding, guessHeaderRow, parseJsonGrid, type Delimiter, type Encoding, type RawCell } from './tabular';
import { readSheets, sheetGrid, workbookSheets, type SheetGrid } from './workbook';
import { readSheetExtras, sqrefColumns, type ExcelTable } from './workbookXml';

export type SourceKind = 'text' | 'json' | 'xlsx';

/** Data rows a preview shows. */
export const PREVIEW_ROWS = 20;
/** Sheet rows a quick first read takes, enough to find the header row and show the preview. */
const QUICK_ROWS = 200;

export interface OpenResult {
  kind: SourceKind;
  sheets: string[];
  encoding: Encoding;
  delimiter: Delimiter;
}

export interface ReadOptions {
  /** The sheet of a workbook; ignored for text files. */
  sheet?: string;
  encoding?: Encoding;
  delimiter?: Delimiter;
  hasHeader: boolean;
  /** The grid row that names the columns; left out, it is guessed. */
  headerRow?: number;
  fillMerged: boolean;
  /** An Excel Table of the sheet: only its range is read, its first row as the header. */
  table?: string;
  /** Only the first rows, for a quick first look. */
  quick?: boolean;
}

export interface ReadResult {
  headers: string[];
  /** The first rows of the grid, above the header too, for choosing the header row. */
  head: RawCell[][];
  preview: RawCell[][];
  /** Data rows that hold a value, and empty ones. A quick read counts only the rows it read. */
  rows: number;
  blankRows: number;
  /** The grid row of the header, and the sheet row (1-based) of grid row 0, for "Header is row N". */
  headerRow: number;
  firstSheetRow: number;
  /** Rows the grid has (for the header-row choice), and in all when the read was quick. */
  gridRows: number;
  totalRows: number;
  columns: ColumnProfile[];
  notes: string[];
  tables: ExcelTable[];
  quick: boolean;
}

export type Progress = (stage: string, done: number, total: number) => void;

interface Loaded extends ProfiledTable {
  schema?: PlanSchema;
  firstCol: number;
}

const NONE: Progress = () => undefined;

export class ImportSession {
  private bytes: ArrayBuffer = new ArrayBuffer(0);
  private kind: SourceKind = 'text';
  private readonly loaded = new Map<string, Loaded>();

  open(bytes: ArrayBuffer, kind: SourceKind): OpenResult {
    this.bytes = bytes;
    this.kind = kind;
    this.loaded.clear();
    if (kind === 'xlsx') return { kind, sheets: workbookSheets(bytes), encoding: 'utf-8', delimiter: ',' };
    const encoding = kind === 'text' ? guessEncoding(bytes) : 'utf-8';
    return { kind, sheets: [], encoding, delimiter: kind === 'text' ? detectDelimiter(decodeBytes(bytes, encoding)) : ',' };
  }

  /** Reads a sheet (or the text) into a profiled table, kept under the sheet's name for planning. */
  read(options: ReadOptions, progress: Progress = NONE): ReadResult {
    const key = options.sheet ?? '';
    let sheet: SheetGrid;
    let tables: ExcelTable[] = [];
    let totalRows: number;
    const lists: Record<number, string[]> = {};
    progress('Reading the file', 0, 1);
    if (this.kind === 'xlsx') {
      const name = options.sheet ?? '';
      const extras = options.quick ? { validations: [], tables: [] } : readSheetExtras(this.bytes, name);
      tables = extras.tables;
      const others = [...new Set(extras.validations.flatMap((v) => (v.range?.sheet && v.range.sheet !== name ? [v.range.sheet] : [])))];
      const read = readSheets(this.bytes, [name, ...others], { rows: options.quick ? QUICK_ROWS : undefined, formulas: !options.quick });
      const ws = read.sheets[name];
      totalRows = read.totalRows;
      progress('Reading the cells', 0, 1);
      const whole = ws ? sheetGrid(ws, options.fillMerged) : plainGrid([]);
      const chosen = options.table ? tables.find((t) => t.name === options.table) : undefined;
      sheet = chosen ? cropGrid(whole, chosen.ref) : whole;
      for (const v of extras.validations) {
        const values = v.list ?? this.rangeValues(v.range, name, whole, read.sheets);
        if (!values || values.length === 0) continue;
        for (const col of sqrefColumns(v.sqref)) lists[col - sheet.firstCol] = values;
      }
    } else {
      const text = decodeBytes(this.bytes, options.encoding ?? 'utf-8');
      sheet = plainGrid(this.kind === 'json' ? parseJsonGrid(text) : gridOfText(text, options.delimiter ?? ','));
      totalRows = sheet.grid.length;
    }
    const table = options.table ? tables.find((t) => t.name === options.table) : undefined;
    const headerRow = table ? 0 : (options.headerRow ?? (options.hasHeader ? guessHeaderRow(sheet.grid) : 0));
    const hasHeader = table ? table.header : options.hasHeader;
    progress('Looking at the columns', 0, 1);
    const profiled = profileTable(sheet, hasHeader, Math.min(headerRow, Math.max(0, sheet.grid.length - 1)), lists);
    this.loaded.set(key, { ...profiled, firstCol: sheet.firstCol });
    progress('Looking at the columns', 1, 1);
    return {
      headers: profiled.table.headers,
      head: sheet.grid.slice(0, PREVIEW_ROWS),
      preview: profiled.table.rows.slice(0, PREVIEW_ROWS),
      rows: profiled.rows,
      blankRows: profiled.blankRows,
      headerRow,
      firstSheetRow: sheet.firstRow + 1,
      gridRows: Math.min(sheet.grid.length, QUICK_ROWS),
      totalRows: Math.max(totalRows - sheet.firstRow, profiled.table.rows.length),
      columns: profiled.columns,
      notes: profiled.notes,
      tables,
      quick: options.quick === true,
    };
  }

  /** The values of a validation's range: in this sheet's grid, or in another sheet read alongside it. */
  private rangeValues(range: { sheet?: string; ref: string } | undefined, name: string, sheet: SheetGrid, sheets: Record<string, WorkSheet>): string[] | undefined {
    if (!range) return undefined;
    const source = !range.sheet || range.sheet === name ? sheet : sheets[range.sheet] ? sheetGrid(sheets[range.sheet] as WorkSheet, false) : undefined;
    if (!source) return undefined;
    const cropped = cropGrid(source, range.ref.includes(':') ? range.ref : `${range.ref}:${range.ref}`);
    const values = cropped.grid.flat().map((v) => textOf(v).trim()).filter((v) => v !== '');
    return [...new Set(values)];
  }

  /** Makes the plan's schema for a sheet: the document with its new fields and options. */
  plan(key: string, doc: BaseDoc, targets: ColumnTarget[]): PlanSchema {
    const loaded = this.require(key);
    const schema = planSchema(doc, loaded.table, targets, loaded.columns.map((c) => ({ hints: c.hints, read: c.detected.read })));
    loaded.schema = schema;
    return schema;
  }

  /** Plans `count` rows from `from` (table rows, blank ones included). */
  rows(key: string, from: number, count: number): PlannedRows & { next: number; total: number } {
    const loaded = this.require(key);
    if (!loaded.schema) throw new Error('Plan the import first');
    const to = Math.min(loaded.table.rows.length, from + count);
    return { ...planRows(loaded.schema, loaded.table, from, to), next: to, total: loaded.table.rows.length };
  }

  /** Key values that appear more than once in a column (an update matches the last of them), with a few examples. */
  duplicates(key: string, col: number): { count: number; examples: string[] } {
    const seen = new Set<string>();
    const repeated = new Set<string>();
    let count = 0;
    for (const row of this.require(key).table.rows) {
      const value = textOf(row[col] ?? null).trim();
      if (value === '') continue;
      if (seen.has(value)) {
        count += 1;
        repeated.add(value);
      } else seen.add(value);
    }
    return { count, examples: [...repeated].slice(0, 5) };
  }

  /** The trimmed text of one column for every table row, for resolving links between bases. */
  columnText(key: string, col: number): string[] {
    return this.require(key).table.rows.map((row) => textOf(row[col] ?? null).trim());
  }

  /** Relations between the sheets read so far, from matching values and lookup formulas. */
  links(keys: string[]): LinkProposal[] {
    return proposeLinks(keys.map((name) => {
      const loaded = this.require(name);
      return { name, table: loaded.table, columns: loaded.columns, firstCol: loaded.firstCol };
    }));
  }

  private require(key: string): Loaded {
    const loaded = this.loaded.get(key);
    if (!loaded) throw new Error('Read the sheet first');
    return loaded;
  }
}
