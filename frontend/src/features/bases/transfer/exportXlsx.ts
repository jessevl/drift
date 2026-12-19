/**
 * @file exportXlsx.ts
 * @description Builds an XLSX workbook of a view, or of every field and row, or the sheet of a pivot as it shows, in the browser (there is no server-side XLSX export): pages of rows are read from the query endpoint, cells keep their types (text, numbers, dates, booleans; options as names; formulas as values; an empty cell shows the text a type conversion kept for it), and xlsxBuild (with SheetJS) is loaded only now to write a workbook that looks like a spreadsheet.
 * Used by: the export menu, the pivot view.
 *
 * The workbook is built in memory, so a view of several hundred thousand rows needs a lot of it; CSV streams from the server
 * for those. Rows are read 500 at a time, the same page size as the grid.
 */
import { queryRows, toBaseRow } from '@/api/baseRowsApi';
import { cellOf } from '@/items/bases/evaluate';
import { cellText } from '@/items/bases/format';
import { liveFields, type BaseDoc, type BaseRow, type FieldDef, type ViewDef } from '@/items/bases/types';
import type { PivotModel } from '../pivot/pivotModel';
import type { PivotSpec } from '../pivot/pivotSpec';
import { viewFieldIds } from '../docOps';
import { keptText } from '../shownValue';
import { saveFile } from './saveFile';
import { XLSX_MAX_ROWS } from './xlsxLimits';

type SheetRow = (string | number | boolean | Date | null)[];

/** One cell as a workbook value of its natural type. */
export function sheetValue(field: FieldDef, value: unknown): string | number | boolean | Date | null {
  if (value === null || value === undefined || value === '') return null;
  switch (field.type) {
    case 'number':
    case 'rating':
    case 'progress':
    case 'autoNumber':
      return typeof value === 'number' ? value : null;
    case 'checkbox':
      return value === true;
    case 'date':
    case 'createdTime':
    case 'lastEditedTime': {
      const start = typeof value === 'string' ? value : typeof value === 'object' && value !== null && 'start' in value ? String((value as { start: unknown }).start) : '';
      if (!/^\d{4}-\d{2}-\d{2}/.test(start)) return cellText(field, value);
      const [y, m, d] = start.slice(0, 10).split('-').map(Number);
      const time = /[T ](\d{2}):(\d{2})/.exec(start);
      return new Date(y as number, (m as number) - 1, d as number, time ? Number(time[1]) : 0, time ? Number(time[2]) : 0);
    }
    default:
      return cellText(field, value);
  }
}

/** One row as workbook values; an empty cell shows the text a conversion kept for it. */
export function sheetRow(fields: FieldDef[], row: BaseRow): SheetRow {
  return fields.map((f) => keptText(row, f) ?? sheetValue(f, cellOf(row, f)));
}

/** What to export: the view as the grid shows it, or every field and row. */
export type XlsxScope = 'view' | 'all';

/** Reads every row of the view (or of the base) and saves them as `<name>.xlsx`. `onProgress` gets the rows read so far; the result has the notes of what did not fit. */
export async function exportXlsx(baseId: string, workspace: string, name: string, doc: BaseDoc, view: ViewDef, scope: XlsxScope = 'view', onProgress?: (rows: number) => void): Promise<{ rows: number; notes: string[] }> {
  const ids = scope === 'view' ? viewFieldIds(doc, view) : liveFields(doc).map((f) => f.id);
  const fields = ids.flatMap((id) => (doc.fields[id] ? [doc.fields[id]] : []));
  const widths = scope === 'view' ? fields.map((f) => view.fields.find((v) => v.id === f.id)?.width) : [];
  const rows: SheetRow[] = [];
  let after: unknown[] | undefined;
  for (;;) {
    const page = await queryRows(baseId, { ...(scope === 'view' ? { viewId: view.id } : {}), after, limit: 500 });
    for (const raw of page.rows) rows.push(sheetRow(fields, toBaseRow(raw, workspace, baseId)));
    onProgress?.(rows.length);
    // One more row than a sheet holds is enough to say that some were left out.
    if (!page.next || rows.length >= XLSX_MAX_ROWS) break;
    after = page.next;
  }
  const { buildWorkbook } = await import('./xlsxBuild');
  const built = buildWorkbook(scope === 'view' ? view.name : name, fields, rows, widths);
  saveFile(`${name}.xlsx`, new Blob([built.bytes.slice()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  return { rows: Math.min(rows.length, XLSX_MAX_ROWS - 1), notes: built.notes };
}

/** The sheet of a pivot as it shows: a column per row field, then one per pivot column named by its header path ("Q1 2026 · Sum of Price"), the lines with their labels filled down; values keep their field's number format, shares are percentages. */
export function pivotSheet(doc: BaseDoc, spec: PivotSpec, model: PivotModel): { fields: FieldDef[]; rows: SheetRow[] } {
  const named = (id: string, name: string, config: FieldDef['config'] = {}): FieldDef => ({ id, name, type: 'number', config });
  const heads: FieldDef[] = (model.rowNames.length > 0 ? model.rowNames : ['Values']).map((name, i) => ({ id: `r${i}`, name, type: 'text', config: {} }));
  const values = model.columns.map((column, i) => {
    const name = model.headers.map((level) => level.find((h) => i >= h.start && i < h.start + h.span)?.label ?? '').filter((l) => l !== '').join(' · ');
    if (spec.show !== 'value') return named(`c${i}`, name, { format: 'percent', decimals: 1 });
    const m = spec.measures[column.measure];
    const field = m && m.agg !== 'count' && m.agg !== 'countUnique' && m.agg !== 'percentChecked' ? doc.fields[m.field] : undefined;
    return named(`c${i}`, name, field?.type === 'number' ? field.config : {});
  });
  const last: string[] = [];
  const rows = model.lines.map((line) => {
    const labels = heads.map((_, i) => {
      const label = line.labels[i] ?? '';
      if (label !== '' || line.kind !== 'leaf') last[i] = label;
      return label !== '' ? label : line.kind === 'leaf' ? (last[i] ?? '') : '';
    });
    const cells = model.columns.map((column) => {
      const shown = model.cell(line, column).shown;
      return shown === null ? null : spec.show === 'value' ? shown : shown * 100;
    });
    return [...labels, ...cells];
  });
  return { fields: [...heads, ...values], rows };
}

/** Saves the pivot as it shows as `<name>.xlsx` (one sheet); the result has the notes of what did not fit. */
export async function exportPivotXlsx(name: string, doc: BaseDoc, spec: PivotSpec, model: PivotModel): Promise<{ notes: string[] }> {
  const { fields, rows } = pivotSheet(doc, spec, model);
  const { buildWorkbook } = await import('./xlsxBuild');
  const built = buildWorkbook(name, fields, rows);
  saveFile(`${name}.xlsx`, new Blob([built.bytes.slice()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  return { notes: built.notes };
}
