/**
 * @file clipboard.ts
 * @description Copy and paste of cell ranges as TSV (and an HTML table for Excel) with type coercion in the viewer's locale, and the clear of a range. Pure: they read rows and fields and return the cell changes to write.
 * Used by: the grid.
 *
 * Copy writes what the cells show (`cellText`: numbers and dates in the locale, members and related rows by name) so a
 * paste into a spreadsheet looks right, and paste reads each cell with the target field's `parseCellText` in the same
 * locale, so a copy pastes back as the same values. Text that does not fit is skipped and counted, so the toast can say
 * so; computed cells are passed over without a count. Lines past the last row become new rows.
 */
import { cellText, missingOptionNames, parseCellText, type TextOptions } from '@/items/bases/format';
import { cellOf } from '@/items/bases/evaluate';
import type { BaseRow, CellValue, FieldDef } from '@/items/bases/types';
import type { Range } from './selection';

/** Cell changes by row id and field id; null clears. */
export type CellChanges = Record<string, Record<string, CellValue>>;

/** Quotes a TSV field the way spreadsheets do when it holds a tab, a newline or a quote. */
function quote(text: string): string {
  return /[\t\n\r"]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** The field types whose cells the server computes: copy reads them, paste, fill and clear pass over them. */
export const COMPUTED_TYPES: ReadonlySet<string> = new Set(['formula', 'lookup', 'rollup', 'autoNumber', 'createdTime', 'lastEditedTime', 'createdBy', 'lastEditedBy']);

/** Whether a field takes written values (not computed, not a reverse relation). */
export function isWritable(field: FieldDef): boolean {
  if (COMPUTED_TYPES.has(field.type)) return false;
  return !(field.type === 'relation' && typeof field.config.reverseOf === 'string' && field.config.reverseOf !== '');
}

/** The texts of a range, row by row, as the cells show them. */
function rangeTexts(rows: BaseRow[], fields: FieldDef[], range: Range, options: TextOptions): string[][] {
  const out: string[][] = [];
  for (let r = range.top; r <= range.bottom; r++) {
    const row = rows[r];
    if (!row) continue;
    const cells: string[] = [];
    for (let c = range.left; c <= range.right; c++) {
      const field = fields[c];
      cells.push(field ? cellText(field, cellOf(row, field), options) : '');
    }
    out.push(cells);
  }
  return out;
}

/** The selected range as TSV. */
export function toTsv(rows: BaseRow[], fields: FieldDef[], range: Range, options: TextOptions = {}): string {
  return rangeTexts(rows, fields, range, options)
    .map((cells) => cells.map(quote).join('\t'))
    .join('\n');
}

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The selected range as an HTML table, the flavor Excel and Sheets read with the cells kept apart (line breaks stay inside a cell). */
export function toHtml(rows: BaseRow[], fields: FieldDef[], range: Range, options: TextOptions = {}): string {
  const body = rangeTexts(rows, fields, range, options)
    .map((cells) => `<tr>${cells.map((t) => `<td>${escapeHtml(t).replace(/\r?\n/g, '<br>')}</td>`).join('')}</tr>`)
    .join('');
  return `<table>${body}</table>`;
}

/** Splits TSV into a grid of text, honoring quoted fields with tabs and newlines. */
export function parseTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const src = text.replace(/\r\n?/g, '\n');
  for (let i = 0; i < src.length; i++) {
    const ch = src.charAt(i);
    if (inQuotes) {
      if (ch === '"' && src.charAt(i + 1) === '"') {
        field += '"';
        i++;
      } else if (ch === '"') inQuotes = false;
      else field += ch;
    } else if (ch === '"' && field === '') inQuotes = true;
    else if (ch === '\t') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export interface PasteResult {
  changes: CellChanges;
  /** The cells of the pasted lines that fell below the last row: one new row each, created in one batch. */
  newRows: Record<string, CellValue>[];
  /** Cells whose text did not fit the field (skipped). */
  skipped: number;
  /** Cells written. */
  written: number;
  /** Multi-line texts pasted into a one-line text field: their lines were joined with spaces. */
  joinedLines: number;
}

/** The grid of a paste: one copied cell pasted onto a selected range fills the range. */
function pasteGrid(text: string, over?: Range): string[][] {
  const grid = parseTsv(text);
  if (over && grid.length === 1 && grid[0]?.length === 1 && (over.bottom > over.top || over.right > over.left)) {
    const value = grid[0][0] ?? '';
    return Array.from({ length: over.bottom - over.top + 1 }, () => Array.from({ length: over.right - over.left + 1 }, () => value));
  }
  return grid;
}

/** Reads pasted TSV starting at (row, col), in the viewer's locale unless `options` names one. */
export function pasteTsv(text: string, rows: BaseRow[], fields: FieldDef[], start: { row: number; col: number }, over?: Range, options: TextOptions = {}): PasteResult {
  const changes: CellChanges = {};
  const newRows: Record<string, CellValue>[] = [];
  let skipped = 0;
  let written = 0;
  let joinedLines = 0;
  pasteGrid(text, over).forEach((line, i) => {
    const row = rows[start.row + i];
    const cells: Record<string, CellValue> = {};
    line.forEach((t, j) => {
      const field = fields[start.col + j];
      // Past the last column, and computed cells, take nothing and are not reported.
      if (!field || !isWritable(field)) return;
      const parsed = parseCellText(field, t, options);
      if (!parsed.ok) {
        skipped += 1;
        return;
      }
      if (field.type === 'text' && /\n/.test(t.trim())) joinedLines += 1;
      if (!row && parsed.value === null) return;
      cells[field.id] = parsed.value;
      written += 1;
    });
    if (row) {
      if (Object.keys(cells).length > 0) changes[row.id] = cells;
    } else newRows.push(cells);
  });
  return { changes, newRows, skipped, written, joinedLines };
}

/** The option names a paste would need that the target select, multi-select and status fields do not have yet, by field id. */
export function missingPasteOptions(text: string, fields: FieldDef[], start: { row: number; col: number }, over?: Range): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const line of pasteGrid(text, over)) {
    line.forEach((t, j) => {
      const field = fields[start.col + j];
      if (!field) return;
      for (const name of missingOptionNames(field, t)) {
        const list = out.get(field.id) ?? [];
        if (!list.some((n) => n.toLowerCase() === name.toLowerCase())) list.push(name);
        out.set(field.id, list);
      }
    });
  }
  return out;
}

/** The changes that clear every cell of a range (computed fields stay). */
export function clearRange(rows: BaseRow[], fields: FieldDef[], range: Range): CellChanges {
  const changes: CellChanges = {};
  for (let r = range.top; r <= range.bottom; r++) {
    const row = rows[r];
    if (!row) continue;
    for (let c = range.left; c <= range.right; c++) {
      const field = fields[c];
      if (field && isWritable(field)) (changes[row.id] ??= {})[field.id] = null;
    }
  }
  return changes;
}

/** Several change sets as one (a later set wins for the same cell). */
export function mergeChanges(parts: CellChanges[]): CellChanges {
  const out: CellChanges = {};
  for (const part of parts) for (const [rowId, cells] of Object.entries(part)) out[rowId] = { ...out[rowId], ...cells };
  return out;
}
