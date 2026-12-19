/**
 * @file selectionSummary.ts
 * @description The status line's text for a block of selected table cells: how many cells, and the sum and average of those that hold numbers (like the base's status line). Nothing for a single cell.
 * Used by: the table's selection extension (it publishes the text to the stage status line).
 */
import { parseNumber } from './parseValues';

const format = (value: number): string => value.toLocaleString(undefined, { maximumFractionDigits: 2 });

/** "6 cells selected · Sum 120 · Average 30", or '' when fewer than two cells are selected. */
export function selectionSummary(cellTexts: readonly string[]): string {
  if (cellTexts.length < 2) return '';
  let summary = `${cellTexts.length} cells selected`;
  const numbers = cellTexts.map((text) => parseNumber(text)).filter((n): n is number => n !== null);
  if (numbers.length > 0) {
    const sum = numbers.reduce((total, n) => total + n, 0);
    summary += ` · Sum ${format(sum)} · Average ${format(sum / numbers.length)}`;
  }
  return summary;
}
