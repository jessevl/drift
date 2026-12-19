/**
 * @file xlsxLimits.ts
 * @description Excel's limits, apart from the workbook builder so the export can stop reading rows without loading SheetJS: rows of a sheet (the header included) and characters of a cell.
 * Used by: exportXlsx.ts, xlsxBuild.ts.
 */
export const XLSX_MAX_ROWS = 1_048_576;
export const XLSX_MAX_CELL = 32_767;
