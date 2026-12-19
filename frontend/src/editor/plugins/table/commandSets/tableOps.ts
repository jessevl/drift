/**
 * @file tableOps.ts
 * @description The table's changes as plain Slate transforms: rows and columns (insert, duplicate, move, delete),
 * widths, the header, banding and frozen-column switches, colours and alignment, pasting a grid over a range of cells, and fresh
 * tables (empty, or from clipboard data). Each takes the Slate editor that holds the table and a location in it (in a
 * page the table sits inside its block, at `[block, 0]`). None of them moves the caret; the callers do.
 * Ported from planneer@a73f6b2:frontend/src/plugins/yoopta/advanced-table/commands.ts
 * Used by: page-editor's table block.
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- Slate interop: elements, nodes and operations are loosely typed */
import { Editor, Path, Transforms, type BaseEditor, type Location } from 'slate';
import { newId } from '@/page-editor/ids';
import type { CellRect } from '@/lib/table/cellRange';
import type { ClipboardCell, ClipboardGrid } from '@/lib/table/clipboard';
import type { BackgroundColor, ColumnAlignment, InsertTableOptions, TableCellElement, TableElement, TableRowElement } from '../types';
import { cloneWithNewIds, createEmptyCell, createEmptyRow, getCellEntry, getRowEntry, getTableEntry, isTableCell, isTableRow, reindexColumnProps, replaceCellText, setTableProps } from './helpers';

/** The text column is 820 px and the table keeps 20 px for its add-column button: a table with few columns spreads over what is left, so it is as wide as the blocks around it, and a wide one keeps 200 px columns and scrolls. */
const TABLE_FILL = 796;
export const defaultColumnWidth = (columns: number): number => Math.max(200, Math.floor(TABLE_FILL / Math.max(1, columns)));

/**
 * Whether the table fills its text column, its columns sharing the width: it was made to fill the column (up to four columns; four at
 * the 200 px floor add up to 800) and every column still has the width it was made with (nobody widened one). The text column is
 * narrower than 820 px with the side panel open or in a small window, where those widths would cut off the last column; a table with
 * more columns, or one someone made wider, keeps its widths and scrolls.
 */
export function tableFitsColumn(table: TableElement): boolean {
  const cells = (table.children[0] as { children?: Array<{ props?: { width?: number } }> } | undefined)?.children ?? [];
  if (cells.length === 0) return false;
  const made = defaultColumnWidth(cells.length);
  if (made * cells.length > TABLE_FILL + 4) return false;
  return cells.every((cell) => (cell.props?.width ?? 200) === made);
}

/** A fresh table (3 by 3 by default; columns as wide as `defaultColumnWidth`). */
export function buildTable(options: Partial<InsertTableOptions> = {}): TableElement {
  const { rows = 3, columns = 3, headerColumn = false, headerRow = false } = options;
  const columnWidth = options.columnWidth ?? defaultColumnWidth(columns);
  const table: TableElement = { id: newId(), type: 'table', children: [], props: { headerColumn, headerRow, columnBackgroundColors: {} } };
  for (let i = 0; i < rows; i++) {
    const row = createEmptyRow(columns, columnWidth);
    if (i === 0 && headerRow) row.children.forEach((cell: any) => { cell.props.asHeader = true; });
    (table.children as any).push(row);
  }
  return table;
}

/**
 * A new table from pasted data. A header row from another app (<thead> or a row of <th>) becomes the table's header row; only data
 * copied from Drift carries cell colours.
 */
export function tableFromGrid(grid: ClipboardGrid): TableElement {
  const rows = grid.cells;
  const headerRow = grid.hasHeaderRow === true && rows.length > 1;
  const columns = Math.max(1, ...rows.map((row) => row.length));
  const table = buildTable({ rows: Math.max(1, rows.length), columns, headerRow });
  (table.children as unknown as TableRowElement[]).forEach((row, r) => {
    (row.children as unknown as TableCellElement[]).forEach((cell, c) => {
      const source = rows[r]?.[c];
      if (!source) return;
      cell.children = [{ text: source.text }] as any;
      if (grid.fromDrift) cell.props = { ...cell.props, backgroundColor: source.backgroundColor ?? null } as TableCellElement['props'];
    });
  });
  return table;
}

/** The table, its path and the column of the cell at `at`. */
export function columnAt(slate: BaseEditor, at: Location): { table: TableElement; tablePath: Path; columnIndex: number } | null {
  const cellPath = getCellEntry(slate, at)?.[1];
  const tableEntry = cellPath && getTableEntry(slate, cellPath);
  return tableEntry ? { table: tableEntry[0], tablePath: tableEntry[1], columnIndex: cellPath[cellPath.length - 1] ?? 0 } : null;
}

/** Sets props on cells, keeping each cell's other props. */
const patchCells = (slate: BaseEditor, cells: Iterable<[unknown, Path]>, patch: Partial<TableCellElement['props']>) => {
  for (const [node, at] of cells) {
    Transforms.setNodes(slate, { props: { ...(node as TableCellElement).props, ...patch } } as any, { at, match: isTableCell });
  }
};

/** The cells of a table that sit in one column. */
const cellsOfColumn = (slate: BaseEditor, tablePath: Path, columnIndex: number) =>
  Array.from(Editor.nodes(slate, { at: tablePath, match: isTableCell })).filter(([, p]) => p[p.length - 1] === columnIndex);

/** Inserts an empty row before or after the row at `at`, each column keeping its width. Returns the new row's path. */
export function insertRow(slate: BaseEditor, at: Location, mode: 'before' | 'after'): Path | null {
  const rowEntry = getRowEntry(slate, at);
  if (!rowEntry) return null;
  const [currentRow, currentRowPath] = rowEntry;
  const insertPath = mode === 'before' ? currentRowPath : Path.next(currentRowPath);
  Editor.withoutNormalizing(slate, () => {
    // The new row keeps each column's width (a pasted table's columns are not all 200 px).
    const fresh = createEmptyRow(currentRow.children.length);
    (fresh.children as unknown as TableCellElement[]).forEach((cell, index) => {
      const width = (currentRow.children[index] as unknown as TableCellElement | undefined)?.props?.width;
      if (width) cell.props = { ...cell.props, width } as TableCellElement['props'];
    });
    Transforms.insertNodes(slate, fresh as any, { at: insertPath });
  });
  return insertPath;
}

export function duplicateRow(slate: BaseEditor, at: Location): void {
  const rowEntry = getRowEntry(slate, at);
  if (!rowEntry) return;
  const [row, rowPath] = rowEntry;
  Editor.withoutNormalizing(slate, () => {
    Transforms.insertNodes(slate, cloneWithNewIds(row) as any, { at: Path.next(rowPath) });
  });
}

/** Removes the row at `at`; the last row stays. True when it went. */
export function deleteRow(slate: BaseEditor, at: Location): boolean {
  const rowPath = getRowEntry(slate, at)?.[1];
  if (!rowPath) return false;
  const tableEntry = getTableEntry(slate, rowPath);
  if (!tableEntry || tableEntry[0].children.length <= 1) return false;
  Editor.withoutNormalizing(slate, () => {
    Transforms.removeNodes(slate, { at: rowPath });
  });
  return true;
}

export function moveRow(slate: BaseEditor, from: Path, to: Path): void {
  Editor.withoutNormalizing(slate, () => {
    Transforms.moveNodes(slate, { at: from, to, match: isTableRow });
  });
}

/** Moves the column of the cell at `from` to the column of the cell at `to`; the per-column props follow. */
export function moveColumn(slate: BaseEditor, from: Path, to: Path): void {
  const tableEntry = getTableEntry(slate, from);
  const fromIdx = from[from.length - 1];
  const toIdx = to[to.length - 1];
  if (!tableEntry || fromIdx === undefined || toIdx === undefined) return;
  const [table, tablePath] = tableEntry;
  Editor.withoutNormalizing(slate, () => {
    table.children.forEach((row, i) => {
      if (!isTableRow(row) || row.children.length <= fromIdx) return;
      Transforms.moveNodes(slate, { at: [...tablePath, i, fromIdx], to: [...tablePath, i, toIdx] });
    });
    setTableProps(slate, tablePath, reindexColumnProps(table.props, { kind: 'move', from: fromIdx, to: toIdx }));
  });
}

/** Inserts an empty column before or after the column of the cell at `at`. Returns the path of its first cell. */
export function insertColumn(slate: BaseEditor, at: Location, mode: 'before' | 'after'): Path | null {
  const column = columnAt(slate, at);
  if (!column) return null;
  const { table, tablePath } = column;
  const insertIndex = mode === 'before' ? column.columnIndex : column.columnIndex + 1;
  Editor.withoutNormalizing(slate, () => {
    table.children.forEach((row, i) => {
      if (isTableRow(row)) Transforms.insertNodes(slate, createEmptyCell() as any, { at: [...tablePath, i, insertIndex] });
    });
    setTableProps(slate, tablePath, reindexColumnProps(table.props, { kind: 'insert', index: insertIndex }));
  });
  return [...tablePath, 0, insertIndex];
}

export function duplicateColumn(slate: BaseEditor, at: Location): void {
  const column = columnAt(slate, at);
  if (!column) return;
  const { table, tablePath, columnIndex } = column;
  Editor.withoutNormalizing(slate, () => {
    table.children.forEach((row, i) => {
      const cell = isTableRow(row) ? row.children[columnIndex] : undefined;
      if (isTableCell(cell)) Transforms.insertNodes(slate, cloneWithNewIds(cell) as any, { at: [...tablePath, i, columnIndex + 1] });
    });
    setTableProps(slate, tablePath, reindexColumnProps(table.props, { kind: 'insert', index: columnIndex + 1 }));
  });
}

/** Removes the column of the cell at `at`; the last column stays. True when it went. The caller takes the caret out first. */
export function deleteColumn(slate: BaseEditor, at: Location): boolean {
  const column = columnAt(slate, at);
  if (!column) return false;
  const { table, tablePath, columnIndex } = column;
  const firstRow = table.children[0];
  if (!isTableRow(firstRow) || firstRow.children.length <= 1) return false; // the last column stays
  Editor.withoutNormalizing(slate, () => {
    // Props first, so nothing reads the column's settings while its cells go
    setTableProps(slate, tablePath, reindexColumnProps(table.props, { kind: 'delete', index: columnIndex }));
    for (let i = table.children.length - 1; i >= 0; i--) {
      const cellPath = [...tablePath, i, columnIndex];
      try {
        if (isTableCell(Editor.node(slate, cellPath)[0])) Transforms.removeNodes(slate, { at: cellPath });
      } catch {
        // The row has no such cell (ragged rows from an old document).
      }
    }
  });
  return true;
}

export function setColumnWidth(slate: BaseEditor, tablePath: Path, columnIndex: number, width: number): void {
  Editor.withoutNormalizing(slate, () => patchCells(slate, cellsOfColumn(slate, tablePath, columnIndex), { width }));
}

export type TableSwitch = 'headerRow' | 'headerColumn' | 'alternatingRows' | 'freezeFirstColumn';

/** Flips a table-level switch; the header switches mark their cells (`asHeader`) too. */
export function toggleTableSwitch(slate: BaseEditor, tablePath: Path, key: TableSwitch): void {
  const entry = getTableEntry(slate, tablePath);
  if (!entry) return;
  const [table] = entry;
  const on = !table.props?.[key];
  Editor.withoutNormalizing(slate, () => {
    if (key === 'headerRow') patchCells(slate, Editor.nodes(slate, { at: [...tablePath, 0], match: isTableCell }), { asHeader: on });
    if (key === 'headerColumn') patchCells(slate, cellsOfColumn(slate, tablePath, 0), { asHeader: on });
    setTableProps(slate, tablePath, { ...table.props, [key]: on });
  });
}

/** Colours a row and each of its cells. */
export function setRowColor(slate: BaseEditor, rowPath: Path, color: BackgroundColor): void {
  Editor.withoutNormalizing(slate, () => {
    try {
      const [row] = Editor.node(slate, rowPath);
      if (!isTableRow(row)) return;
      Transforms.setNodes(slate, { props: { ...row.props, backgroundColor: color } } as any, { at: rowPath });
      row.children.forEach((cell, i) => {
        if (isTableCell(cell)) Transforms.setNodes(slate, { props: { ...cell.props, backgroundColor: color } } as any, { at: [...rowPath, i] });
      });
    } catch {
      // The row is gone.
    }
  });
}

/** Sets or clears (a falsy value) one column's entry of a table-level record: its colour or its alignment. */
export function setColumnEntry(slate: BaseEditor, tablePath: Path, key: 'columnBackgroundColors' | 'columnAlignments', columnIndex: number, value: BackgroundColor | ColumnAlignment | null): void {
  const entry = getTableEntry(slate, tablePath);
  if (!entry) return;
  const [table] = entry;
  const record: Record<number, unknown> = { ...table.props?.[key] };
  if (value) record[columnIndex] = value;
  else delete record[columnIndex];
  setTableProps(slate, tablePath, { ...table.props, [key]: record });
}

/**
 * Pastes a grid of cells with its top-left at the target's top-left, adding rows and columns when it runs past the edge. When the
 * target is a larger selection that the grid fits into a whole number of times (one value into ten cells), the grid is repeated to
 * fill it, like a spreadsheet does. Returns the path of the last cell written.
 */
export function pasteGrid(slate: BaseEditor, grid: ClipboardGrid, target: CellRect): Path | null {
  const tableEntry = getTableEntry(slate, target.tablePath);
  if (!tableEntry) return null;
  const [table, tablePath] = tableEntry;

  const source = grid.cells;
  const sourceRows = source.length;
  const sourceCols = Math.max(0, ...source.map((row) => row.length));
  if (sourceRows === 0 || sourceCols === 0) return null;

  const targetRows = target.bottom - target.top + 1;
  const targetCols = target.right - target.left + 1;
  const tile = targetRows % sourceRows === 0 && targetCols % sourceCols === 0;
  const outRows = tile ? targetRows : sourceRows;
  const outCols = tile ? targetCols : sourceCols;

  const rows = table.children as unknown as TableRowElement[];
  const rowCount = rows.length;
  const firstRowCells = (rows[0]?.children ?? []) as unknown as TableCellElement[];
  const colCount = firstRowCells.length;
  const extraCols = Math.max(0, target.left + outCols - colCount);
  const extraRows = Math.max(0, target.top + outRows - rowCount);
  const newColumnWidth = firstRowCells[colCount - 1]?.props?.width || 200;

  Editor.withoutNormalizing(slate, () => {
    if (extraCols > 0) {
      rows.forEach((_, rowIndex) => {
        for (let k = 0; k < extraCols; k++) {
          Transforms.insertNodes(slate, createEmptyCell(newColumnWidth) as any, { at: [...tablePath, rowIndex, colCount + k] });
        }
      });
    }

    if (extraRows > 0) {
      const widths = [...firstRowCells.map((cell) => cell.props?.width || 200), ...Array.from({ length: extraCols }, () => newColumnWidth)];
      for (let k = 0; k < extraRows; k++) {
        const row = { ...createEmptyRow(0), children: widths.map((width) => createEmptyCell(width)) };
        Transforms.insertNodes(slate, row as any, { at: [...tablePath, rowCount + k] });
      }
    }

    for (let r = 0; r < outRows; r++) {
      for (let c = 0; c < outCols; c++) {
        const cell: ClipboardCell = source[r % sourceRows]?.[c % sourceCols] ?? { text: '' };
        const cellPath = [...tablePath, target.top + r, target.left + c];
        replaceCellText(slate, cellPath, cell.text);

        // Only our own tables carry colors; external data keeps the target's formatting
        if (grid.fromDrift) {
          const [node] = Editor.node(slate, cellPath);
          const props = (node as unknown as TableCellElement).props;
          Transforms.setNodes(slate, { props: { ...props, backgroundColor: cell.backgroundColor ?? null } } as any, { at: cellPath });
        }
      }
    }
  });
  return [...tablePath, target.top + outRows - 1, target.left + outCols - 1];
}
