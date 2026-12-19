/**
 * @file selection.ts
 * @description The grid's selection model, as in a spreadsheet: one cell, a rectangular range, a whole row or column, plus further ranges added with ⌘-click. Arrow keys move the focus (Shift extends the range, ⌘ or Ctrl jumps to the edge of the block of filled cells), Tab and Enter step through, and every range is normalized for reading.
 * Used by: the grid and the status bar summary.
 */

export interface CellPos {
  row: number;
  col: number;
}

/** The anchor is where the current range started; the focus is the cell that moves. `extra` holds the ranges added before with ⌘-click. */
export interface Selection {
  anchor: CellPos;
  focus: CellPos;
  extra?: Range[];
}

export interface Range {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

export const single = (row: number, col: number): Selection => ({ anchor: { row, col }, focus: { row, col } });

/** The current range (the one the focus is in). */
export function rangeOf(sel: Selection): Range {
  return {
    top: Math.min(sel.anchor.row, sel.focus.row),
    bottom: Math.max(sel.anchor.row, sel.focus.row),
    left: Math.min(sel.anchor.col, sel.focus.col),
    right: Math.max(sel.anchor.col, sel.focus.col),
  };
}

/** Every range of the selection, the ⌘-clicked ones first and the current one last. */
export function rangesOf(sel: Selection): Range[] {
  return [...(sel.extra ?? []), rangeOf(sel)];
}

/** ⌘-click: keeps what is selected and starts a new range at the cell. */
export function addRange(sel: Selection | null, row: number, col: number): Selection {
  if (!sel) return single(row, col);
  return { anchor: { row, col }, focus: { row, col }, extra: rangesOf(sel) };
}

const clamp = (n: number, max: number) => Math.max(0, Math.min(max, n));

export type MoveKey = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' | 'Tab' | 'Enter' | 'Home' | 'End' | 'PageUp' | 'PageDown';

/**
 * Where ⌘-arrow lands from a cell, as in a spreadsheet: from a filled cell whose neighbor is filled, the last filled cell
 * of the block; otherwise the next filled cell in that direction, or the edge of the grid.
 */
export function edgeOf(from: number, step: 1 | -1, count: number, filled: (i: number) => boolean): number {
  const last = step > 0 ? count - 1 : 0;
  if (from === last) return from;
  let i = from;
  if (filled(from) && filled(from + step)) {
    while (i !== last && filled(i + step)) i += step;
    return i;
  }
  i += step;
  while (i !== last && !filled(i)) i += step;
  return i;
}

interface MoveOptions {
  shift: boolean;
  rows: number;
  cols: number;
  page?: number;
  ctrl?: boolean;
  /** Whether a cell holds a value, for ⌘-arrow; without it ⌘-arrow goes to the edge of the grid. */
  filled?: (row: number, col: number) => boolean;
}

/** The selection after a movement key. `rows` and `cols` are the counts; `page` is how many rows a page key moves. */
export function move(sel: Selection, key: MoveKey, options: MoveOptions): Selection {
  const { rows, cols, shift, ctrl = false, page = 10, filled } = options;
  if (rows === 0 || cols === 0) return sel;
  let { row, col } = sel.focus;
  const jumpRow = (step: 1 | -1) => (filled ? edgeOf(row, step, rows, (r) => filled(r, col)) : step > 0 ? rows - 1 : 0);
  const jumpCol = (step: 1 | -1) => (filled ? edgeOf(col, step, cols, (c) => filled(row, c)) : step > 0 ? cols - 1 : 0);
  switch (key) {
    case 'ArrowUp':
      row = ctrl ? jumpRow(-1) : row - 1;
      break;
    case 'ArrowDown':
      row = ctrl ? jumpRow(1) : row + 1;
      break;
    case 'ArrowLeft':
      col = ctrl ? jumpCol(-1) : col - 1;
      break;
    case 'ArrowRight':
      col = ctrl ? jumpCol(1) : col + 1;
      break;
    case 'Tab':
      if (shift) {
        if (col === 0 && row > 0) {
          row -= 1;
          col = cols - 1;
        } else col -= 1;
      } else if (col === cols - 1 && row < rows - 1) {
        row += 1;
        col = 0;
      } else col += 1;
      return single(clamp(row, rows - 1), clamp(col, cols - 1));
    case 'Enter':
      row += shift ? -1 : 1;
      return single(clamp(row, rows - 1), sel.focus.col);
    case 'Home':
      col = 0;
      if (ctrl) row = 0;
      break;
    case 'End':
      col = cols - 1;
      if (ctrl) row = rows - 1;
      break;
    case 'PageUp':
      row -= page;
      break;
    case 'PageDown':
      row += page;
      break;
  }
  const focus = { row: clamp(row, rows - 1), col: clamp(col, cols - 1) };
  return shift ? { anchor: sel.anchor, focus, extra: sel.extra } : { anchor: focus, focus };
}

/** Selects a whole row. */
export const selectRow = (row: number, cols: number): Selection => ({ anchor: { row, col: 0 }, focus: { row, col: Math.max(0, cols - 1) } });

/** Shift-click on a row header: the rows from the anchor's row to this one, whole. */
export const extendRows = (sel: Selection | null, row: number, cols: number): Selection =>
  sel ? { anchor: { row: sel.anchor.row, col: 0 }, focus: { row, col: Math.max(0, cols - 1) } } : selectRow(row, cols);

/** Selects a whole column. */
export const selectColumn = (col: number, rows: number): Selection => ({ anchor: { row: 0, col }, focus: { row: Math.max(0, rows - 1), col } });

const inRange = (r: Range, row: number, col: number) => row >= r.top && row <= r.bottom && col >= r.left && col <= r.right;

/** Whether a cell is inside the selection (any of its ranges). */
export function contains(sel: Selection, row: number, col: number): boolean {
  return inRange(rangeOf(sel), row, col) || (sel.extra ?? []).some((r) => inRange(r, row, col));
}

/** Whether a row has a cell in the selection. */
export function rowSelected(sel: Selection, row: number): boolean {
  return rangesOf(sel).some((r) => row >= r.top && row <= r.bottom);
}

/** Whether the selection is more than one cell. */
export function isMulti(sel: Selection): boolean {
  const r = rangeOf(sel);
  return (sel.extra?.length ?? 0) > 0 || r.bottom > r.top || r.right > r.left;
}

/** Escape: a range collapses to its focused cell; a single cell is let go. */
export function escape(sel: Selection): Selection | null {
  return isMulti(sel) ? single(sel.focus.row, sel.focus.col) : null;
}

/** Keeps a selection inside a grid that shrank. */
export function clampSelection(sel: Selection, rows: number, cols: number): Selection {
  const fix = (p: CellPos): CellPos => ({ row: clamp(p.row, rows - 1), col: clamp(p.col, cols - 1) });
  const fixRange = (r: Range): Range => ({ top: clamp(r.top, rows - 1), bottom: clamp(r.bottom, rows - 1), left: clamp(r.left, cols - 1), right: clamp(r.right, cols - 1) });
  return { anchor: fix(sel.anchor), focus: fix(sel.focus), ...(sel.extra?.length ? { extra: sel.extra.map(fixRange) } : {}) };
}
