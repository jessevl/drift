/**
 * @file sheetTable.ts
 * @description From a sheet's grid to the table the import maps: crop to an Excel Table's range, pick the header row, carry hyperlinks and error cells over to data rows, and profile every column (detected type, workbook hints, list validations, translated formulas) with the notes the report shows.
 * Used by: the import session.
 */
import type { FormulaColumn } from './formulas';
import { analyzeFormulas } from './formulas';
import { detectColumn, textOf, type ColumnHints, type Detected } from './detect';
import { colIndex } from './excelFormula';
import { isBlankRow, tableOf, type RawCell, type Table } from './tabular';
import type { SheetGrid } from './workbook';

/** One column of the file as the mapping step shows it. */
export interface ColumnProfile {
  header: string;
  detected: Detected;
  hints: ColumnHints;
  /** No data row holds a value: the column is skipped unless the person maps it. */
  empty: boolean;
  /** The first few values, for the mapping step. */
  sample: string;
  formula?: FormulaColumn;
}

/** A grid with no workbook extras (CSV, TSV, JSON, pasted rows). */
export function plainGrid(grid: RawCell[][]): SheetGrid {
  return { grid, firstRow: 0, firstCol: 0, links: {}, errors: [], formulas: {}, hints: [], hidden: [], merges: 0 };
}

/** Parses "B3:F120" into 0-based bounds. */
function bounds(ref: string): { r0: number; c0: number; r1: number; c1: number } | null {
  const m = /^\$?([A-Z]{1,3})\$?(\d+):\$?([A-Z]{1,3})\$?(\d+)$/.exec(ref.trim());
  if (!m) return null;
  return { c0: colIndex(m[1] as string), r0: Number(m[2]) - 1, c1: colIndex(m[3] as string), r1: Number(m[4]) - 1 };
}

/** The part of a grid an A1 range covers, with its links, errors, formulas and hints moved along. */
export function cropGrid(sheet: SheetGrid, ref: string): SheetGrid {
  const b = bounds(ref);
  if (!b) return sheet;
  const top = b.r0 - sheet.firstRow;
  const left = b.c0 - sheet.firstCol;
  const height = b.r1 - b.r0 + 1;
  const width = b.c1 - b.c0 + 1;
  const inRow = (g: number) => g >= top && g < top + height;
  const moveCols = <T,>(byCol: Record<number, Record<number, T>>) => {
    const out: Record<number, Record<number, T>> = {};
    for (const [col, rows] of Object.entries(byCol)) {
      const c = Number(col) - left;
      if (c < 0 || c >= width) continue;
      for (const [row, v] of Object.entries(rows)) if (inRow(Number(row))) (out[c] ??= {})[Number(row) - top] = v;
    }
    return out;
  };
  return {
    grid: Array.from({ length: height }, (_, r) => Array.from({ length: width }, (_, c) => sheet.grid[top + r]?.[left + c] ?? null)),
    firstRow: b.r0,
    firstCol: b.c0,
    links: moveCols(sheet.links),
    formulas: moveCols(sheet.formulas),
    errors: sheet.errors.filter((e) => inRow(e.row) && e.col >= left && e.col < left + width).map((e) => ({ row: e.row - top, col: e.col - left, text: e.text })),
    hints: Array.from({ length: width }, (_, c) => sheet.hints[left + c] ?? {}),
    hidden: sheet.hidden.filter(inRow).map((g) => g - top),
    merges: sheet.merges,
  };
}

export interface ProfiledTable {
  table: Table;
  columns: ColumnProfile[];
  /** Data rows that hold a value, and empty ones (they are skipped). */
  rows: number;
  blankRows: number;
  notes: string[];
}

/** Builds the table below the header row and profiles its columns. `lists` holds the values of list validations by grid column. */
export function profileTable(sheet: SheetGrid, hasHeader: boolean, headerRow: number, lists: Record<number, string[]> = {}): ProfiledTable {
  const table = tableOf(sheet.grid, hasHeader, headerRow);
  const dataStart = headerRow + (hasHeader ? 1 : 0);
  const toData = (g: number) => g - dataStart;
  const links: Record<number, Record<number, string>> = {};
  for (const [col, rows] of Object.entries(sheet.links)) {
    for (const [g, url] of Object.entries(rows)) if (toData(Number(g)) >= 0) (links[Number(col)] ??= {})[toData(Number(g))] = url;
  }
  table.links = links;
  table.errors = sheet.errors.filter((e) => toData(e.row) >= 0).map((e) => ({ ...e, row: toData(e.row) }));
  const notes: string[] = [];
  let blankRows = 0;
  for (const row of table.rows) if (isBlankRow(row)) blankRows += 1;

  const columns = table.headers.map((header, col): ColumnProfile => {
    const values = table.rows.map((r) => r[col] ?? null);
    const hints: ColumnHints = { ...(sheet.hints[col] ?? {}) };
    const linkCount = Object.keys(links[col] ?? {}).length;
    if (linkCount > 0) hints.links = linkCount;
    else delete hints.links;
    if (lists[col]) hints.options = lists[col];
    const formulas: Record<number, string> = {};
    for (const [g, f] of Object.entries(sheet.formulas[col] ?? {})) if (toData(Number(g)) >= 0) formulas[Number(g)] = f;
    const filled = values.filter((v) => v !== null && textOf(v).trim() !== '').length;
    const formula = analyzeFormulas({ formulas, filled: Math.max(filled, Object.keys(formulas).length), col, firstRow: sheet.firstRow, firstCol: sheet.firstCol, width: table.headers.length });
    if (formula?.kind === 'values') notes.push(`"${header}" imports as values: ${formula.note}.`);
    const sample = values.filter((v) => v !== null && v !== '').slice(0, 3).map(textOf).join(' · ');
    return { header, detected: detectColumn(values, hints), hints, empty: filled === 0 && !formula, sample, ...(formula ? { formula } : {}) };
  });

  const hidden = sheet.hidden.filter((g) => g >= dataStart).length;
  if (hidden > 0) notes.push(`${hidden.toLocaleString()} ${hidden === 1 ? 'row is' : 'rows are'} hidden in the workbook; ${hidden === 1 ? 'it is' : 'they are'} imported too.`);
  if (sheet.merges > 0) notes.push(`${sheet.merges.toLocaleString()} merged ${sheet.merges === 1 ? 'area' : 'areas'} in the sheet.`);
  if (table.errors.length > 0) notes.push(`${table.errors.length.toLocaleString()} ${table.errors.length === 1 ? 'cell holds' : 'cells hold'} an error such as #N/A and ${table.errors.length === 1 ? 'is' : 'are'} left empty.`);
  return { table, columns, rows: table.rows.length - blankRows, blankRows, notes };
}
