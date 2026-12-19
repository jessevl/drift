/**
 * @file types.ts
 * @description The simple table's element types: a table of rows of rich-text cells, with a few looks (header row and column, banding, column colors and alignment).
 * Ported from planneer@a73f6b2:frontend/src/plugins/yoopta/advanced-table/types.ts
 *
 * Typed columns, filters, sorting and totals moved to bases (`.dbase`). A document saved with those props keeps them in
 * its JSON (Slate keeps unknown props), but nothing here reads them; `lib/table/tableToBase` does, when the table is
 * converted.
 */
import type { StoredElement } from '@/editor/stored';
import type { BackgroundColor } from '@/lib/table/types';

export type { BackgroundColor };

/** Horizontal alignment of a column's cells. */
export type ColumnAlignment = 'left' | 'center' | 'right';

export type TableCellElementProps = {
  width: number;
  asHeader: boolean;
  backgroundColor?: BackgroundColor;
};

export type TableRowElementProps = {
  backgroundColor?: BackgroundColor;
};

export type TableElementProps = {
  headerRow?: boolean;
  headerColumn?: boolean;
  /** Alternating row colors (zebra striping). */
  alternatingRows?: boolean;
  /** Column-level background colors, by column position. */
  columnBackgroundColors?: Record<number, BackgroundColor>;
  /** Column alignment, by column position. */
  columnAlignments?: Record<number, ColumnAlignment>;
  /** Keep the first column in view when scrolling sideways. */
  freezeFirstColumn?: boolean;
};

export type TableElement = StoredElement<'table', TableElementProps>;
export type TableCellElement = StoredElement<'table-data-cell', TableCellElementProps>;
export type TableRowElement = StoredElement<'table-row', TableRowElementProps>;

export type InsertTableOptions = {
  rows: number;
  columns: number;
  columnWidth?: number;
  headerColumn?: boolean;
  headerRow?: boolean;
};
