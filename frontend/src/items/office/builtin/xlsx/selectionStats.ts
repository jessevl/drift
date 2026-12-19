/**
 * @file selectionStats.ts
 * @description What the stage's status line says about the selected cells, as a spreadsheet's does: with more than one cell selected, the sum, average and count of its numbers, and how many cells hold something ("Sum 1,250 · Average 416.67 · Count 3"); with no numbers, the count alone. One cell, or nothing filled, says nothing.
 * Used by: the data plugin (dataPlugin.ts).
 */
import type { RangeCell } from './rangeOps';

/** Selections larger than this are not read for the status line: the sums would cost more than they say. */
export const STATS_MAX_CELLS = 200_000;

const NUMBER = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });

export function selectionStats(cells: readonly (readonly RangeCell[])[]): string | null {
  let selected = 0;
  let filled = 0;
  let numbers = 0;
  let sum = 0;
  for (const row of cells) {
    for (const cell of row) {
      selected += 1;
      if (cell.value.kind === 'empty') continue;
      filled += 1;
      if (cell.value.kind === 'number') {
        numbers += 1;
        sum += cell.value.value;
      }
    }
  }
  if (selected < 2 || filled === 0) return null;
  if (numbers === 0) return `Count ${NUMBER.format(filled)}`;
  return `Sum ${NUMBER.format(sum)} · Average ${NUMBER.format(sum / numbers)} · Count ${NUMBER.format(filled)}`;
}
