/**
 * @file windowSelection.ts
 * @description Keeps the grid's selection on the same lines of the view when a window of a large base moves: the rows far behind the scroll are dropped (the window keeps a bounded number) or a jump reads another stretch, and the selection, which counts from the window's first row, shifts with its start.
 * Used by: the base view and the embedded base.
 */
import type { Selection } from './grid/selection';

/** The selection after the window's first row moved from line `from` to line `to`; null when its focus left the window. */
export function shiftSelection(selection: Selection, from: number, to: number): Selection | null {
  const delta = from - to;
  if (delta === 0) return selection;
  const focus = { ...selection.focus, row: selection.focus.row + delta };
  if (focus.row < 0) return null;
  return { anchor: { ...selection.anchor, row: Math.max(0, selection.anchor.row + delta) }, focus };
}
