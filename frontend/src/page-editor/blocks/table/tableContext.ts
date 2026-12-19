/**
 * @file tableContext.ts
 * @description What a table's rows and cells read from the table around them: its props (header row and column, colours,
 * alignment), its size, whether it fills the text column, the rectangle of selected cells, and how a first-row cell opens its
 * column's menu or resizes its column. A cell is redrawn when this changes (a switch in the options, a row added above it), not
 * on every letter typed in another cell: the value is memoised on those parts alone.
 * Used by: TableView (provides it), CellView (reads it).
 */
import { createContext } from 'react';
import type { Path } from 'slate';
import type { TableElementProps } from '@/editor/plugins/table/types';
import type { CellRect } from '@/lib/table/cellRange';

export interface TableUi {
  blockId: string;
  tablePath: Path;
  props: TableElementProps;
  columnCount: number;
  /** The table fills the text column, its columns sharing the width (tableFitsColumn). */
  fit: boolean;
  readOnly: boolean;
  /** The cells a selection across cells covers, or null. */
  rect: CellRect | null;
  openColumnMenu: (columnIndex: number, anchor: HTMLElement) => void;
  /** A first-row cell's column edge is dragged: `start` once (with the cell), then `move` with each width. */
  resizeStart: (cell: HTMLElement) => void;
  resizeMove: (columnIndex: number, width: number) => void;
}

export const TableUiContext = createContext<TableUi | null>(null);

/** Whether the cell at (`row`, `column`) is in the selected rectangle. */
export function inRect(rect: CellRect | null, row: number, column: number): boolean {
  return rect !== null && row >= rect.top && row <= rect.bottom && column >= rect.left && column <= rect.right;
}
