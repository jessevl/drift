/**
 * @file tileLayout.ts
 * @description How many "Jump back in" tiles fit a row for a given width, and how many tiles to show: whole rows only, so no row is left half empty.
 * Why: Home answers to the width of its own stage (the side panel changes it), not the viewport's.
 *
 * Used by: JumpBackIn.
 */

const TILE_MIN = 168;
const TILE_GAP = 14;
const TILE_ROWS = 2;

/** Columns of at least TILE_MIN that fit the width (at least one). */
export function tileColumns(width: number): number {
  if (width <= 0) return 1;
  return Math.max(1, Math.floor((width + TILE_GAP) / (TILE_MIN + TILE_GAP)));
}

/** The tiles to show: up to TILE_ROWS full rows, or everything when it fits one row. */
export function tilesToShow(count: number, columns: number): number {
  if (count <= columns) return count;
  const rows = Math.min(TILE_ROWS, Math.floor(count / columns));
  return Math.max(columns, rows * columns);
}
