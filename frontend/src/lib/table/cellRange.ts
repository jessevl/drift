/**
 * @file cellRange.ts
 * @description Rectangular cell ranges, the way spreadsheets select cells.
 * Ported from planneer@a73f6b2:frontend/src/plugins/yoopta/advanced-table/utils/cellRange.ts
 * Used by: the table plugin (selection, copy, paste, delete) and its toolbar.
 */
import type { BaseEditor, Path, Range as SlateRange } from 'slate';
import { Editor, Element, Node, Path as SlatePath, Range } from 'slate';

/** A cell of the table: a `table-data-cell` element. */
export type CellElement = Element;

const isTableCellElement = (n: unknown): n is CellElement => Element.isElement(n) && (n as unknown as { type: string }).type === 'table-data-cell';

export type CellRect = {
  tablePath: Path;
  top: number;
  bottom: number;
  left: number;
  right: number;
};

const cellPathAt = (slate: BaseEditor, point: SlateRange['anchor']): Path | null => {
  try {
    const entry = Editor.above(slate, { at: point, match: isTableCellElement });
    return entry ? entry[1] : null;
  } catch {
    return null;
  }
};

/**
 * The rectangle of cells spanned by a selection: every cell between the
 * rows and columns of its two ends, not the cells in reading order between them.
 */
export function getCellRect(slate: BaseEditor, range: SlateRange | null = slate.selection): CellRect | null {
  if (!range || !Range.isRange(range)) return null;

  const fromPath = cellPathAt(slate, Range.start(range));
  const toPath = cellPathAt(slate, Range.end(range));
  if (!fromPath || !toPath) return null;

  const tablePath = SlatePath.parent(SlatePath.parent(fromPath));
  if (!SlatePath.equals(tablePath, SlatePath.parent(SlatePath.parent(toPath)))) return null;

  const [fromRow = 0, fromCol = 0] = fromPath.slice(-2);
  const [toRow = 0, toCol = 0] = toPath.slice(-2);

  return {
    tablePath,
    top: Math.min(fromRow, toRow),
    bottom: Math.max(fromRow, toRow),
    left: Math.min(fromCol, toCol),
    right: Math.max(fromCol, toCol),
  };
}

export const isMultiCellRect = (rect: CellRect | null): rect is CellRect =>
  !!rect && (rect.top !== rect.bottom || rect.left !== rect.right);

/** Cells inside the rectangle, row by row */
export function getCellsInRect(
  slate: BaseEditor,
  rect: CellRect
): [CellElement, Path][][] {
  const table = Node.get(slate, rect.tablePath) as Element;
  const rows: [CellElement, Path][][] = [];

  for (let r = rect.top; r <= rect.bottom; r++) {
    const row = table.children[r];
    if (!Element.isElement(row)) continue;
    const cells: [CellElement, Path][] = [];
    for (let c = rect.left; c <= rect.right; c++) {
      const cell = row.children[c];
      if (isTableCellElement(cell)) cells.push([cell, [...rect.tablePath, r, c]]);
    }
    rows.push(cells);
  }

  return rows;
}
