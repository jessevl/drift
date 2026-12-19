/**
 * @file rangeOps.ts
 * @description The pure part of the spreadsheet's sort and fill commands: given the cells of a block as the engine reads them, the cells it should hold afterwards. Sorting moves whole rows (formulas are moved with them, as Excel does); fill copies the first row or column over the rest, shifting relative references.
 *
 * Cell formats stay where they are: the edit batches the worker-backed editor accepts write values and formulas, not styles (docs/known-issues.md, "Office editing").
 * Used by: dataPlugin (the spreadsheet's Data commands).
 */
import { shiftFormula } from './formulaShift';

type ErrorValue = '#DIV/0!' | '#N/A' | '#NAME?' | '#NULL!' | '#NUM!' | '#REF!' | '#VALUE!' | '#SPILL!' | '#CALC!';

/** A cell value as the engine reports it (mirrors `XlsxCellValue`). */
export type CellValue =
  | { kind: 'empty' }
  | { kind: 'number'; value: number }
  | { kind: 'text'; value: string }
  | { kind: 'bool'; value: boolean }
  | { kind: 'error'; value: ErrorValue };

export interface RangeCell {
  value: CellValue;
  /** Formula source without `=`, or null. */
  formula: string | null;
}

export type SortDirection = 'ascending' | 'descending';

const EMPTY: RangeCell = { value: { kind: 'empty' }, formula: null };

/** Excel's order across kinds: numbers, then text, then booleans, then errors; empty cells always last. */
const KIND_ORDER: Record<CellValue['kind'], number> = { number: 0, text: 1, bool: 2, error: 3, empty: 4 };

function compareValues(a: CellValue, b: CellValue): number {
  if (a.kind !== b.kind) return KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
  switch (a.kind) {
    case 'number':
      return a.value - (b as { value: number }).value;
    case 'text':
      return a.value.localeCompare((b as { value: string }).value, undefined, { sensitivity: 'base', numeric: true });
    case 'bool':
      return Number(a.value) - Number((b as { value: boolean }).value);
    default:
      return 0;
  }
}

function isEmpty(cell: RangeCell | undefined): boolean {
  return !cell || (cell.value.kind === 'empty' && cell.formula === null);
}

/**
 * Whether the first row of a block reads as a header, the way Excel guesses it: every cell of it is text, and the
 * rows below are not all text in some column (a number, a date, a boolean or a blank under a text label).
 */
export function looksLikeHeader(cells: readonly (readonly RangeCell[])[]): boolean {
  if (cells.length < 2) return false;
  const [first = [], ...rest] = cells;
  if (!first.every((cell) => cell.value.kind === 'text' && cell.formula === null)) return false;
  return first.some((_, col) => rest.some((row) => row[col]?.value.kind !== 'text'));
}

/**
 * The block's rows sorted by the values in column `key` (zero-based within the block); rows with an empty key stay last
 * in both directions, ties keep their order. Formulas move with their row.
 */
export function sortRows(cells: readonly (readonly RangeCell[])[], key: number, direction: SortDirection): RangeCell[][] {
  const sign = direction === 'ascending' ? 1 : -1;
  const order = cells.map((row, index) => ({ row, index }));
  order.sort((a, b) => {
    const va = a.row[key]?.value ?? EMPTY.value;
    const vb = b.row[key]?.value ?? EMPTY.value;
    if (va.kind === 'empty' || vb.kind === 'empty') return KIND_ORDER[va.kind] - KIND_ORDER[vb.kind] || a.index - b.index;
    return sign * compareValues(va, vb) || a.index - b.index;
  });
  return order.map(({ row, index }, target) => row.map((cell) => (cell.formula === null ? cell : { value: cell.value, formula: shiftFormula(cell.formula, target - index, 0) })));
}

/**
 * The block after a fill: `down` copies the first row over the rows below it, `right` the first column over the columns
 * right of it. Formulas are shifted by the distance from their source, values are copied as they are, and an empty
 * source clears its targets.
 */
export function fillCells(cells: readonly (readonly RangeCell[])[], direction: 'down' | 'right'): RangeCell[][] {
  return cells.map((row, r) =>
    row.map((_, c) => {
      const source = (direction === 'down' ? cells[0]?.[c] : row[0]) ?? EMPTY;
      const distance = direction === 'down' ? r : c;
      if (distance === 0) return source;
      if (isEmpty(source)) return EMPTY;
      return source.formula === null ? source : { value: source.value, formula: shiftFormula(source.formula, direction === 'down' ? distance : 0, direction === 'right' ? distance : 0) };
    }),
  );
}

/** Whether any cell of the block is filled, for growing a single selected cell into its table. */
export function hasContent(cells: readonly (readonly RangeCell[])[]): boolean {
  return cells.some((row) => row.some((cell) => !isEmpty(cell)));
}

/** An inclusive, zero-based rectangle of cells. */
export interface CellRect {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

/**
 * The filled block around `seed` (Excel's "current region"): the rectangle grows while a cell next to it, diagonals
 * included, is filled. Coordinates are within `cells`. `open` names the sides where the region reached the edge of
 * `cells` and could continue beyond what was read.
 */
export function currentRegion(cells: readonly (readonly RangeCell[])[], seed: { row: number; col: number }): { rect: CellRect; open: { up: boolean; down: boolean; left: boolean; right: boolean } } {
  const rows = cells.length;
  const cols = cells[0]?.length ?? 0;
  const filled = (r: number, c: number) => r >= 0 && c >= 0 && r < rows && c < cols && !isEmpty(cells[r]?.[c]);
  const rowHas = (r: number, from: number, to: number) => {
    for (let c = Math.max(0, from); c <= Math.min(cols - 1, to); c += 1) if (filled(r, c)) return true;
    return false;
  };
  const colHas = (c: number, from: number, to: number) => {
    for (let r = Math.max(0, from); r <= Math.min(rows - 1, to); r += 1) if (filled(r, c)) return true;
    return false;
  };
  const rect = { top: seed.row, left: seed.col, bottom: seed.row, right: seed.col };
  for (let changed = true; changed; ) {
    changed = false;
    if (rect.top > 0 && rowHas(rect.top - 1, rect.left - 1, rect.right + 1)) {
      rect.top -= 1;
      changed = true;
    }
    if (rect.bottom < rows - 1 && rowHas(rect.bottom + 1, rect.left - 1, rect.right + 1)) {
      rect.bottom += 1;
      changed = true;
    }
    if (rect.left > 0 && colHas(rect.left - 1, rect.top - 1, rect.bottom + 1)) {
      rect.left -= 1;
      changed = true;
    }
    if (rect.right < cols - 1 && colHas(rect.right + 1, rect.top - 1, rect.bottom + 1)) {
      rect.right += 1;
      changed = true;
    }
  }
  return { rect, open: { up: rect.top === 0, down: rect.bottom === rows - 1, left: rect.left === 0, right: rect.right === cols - 1 } };
}
