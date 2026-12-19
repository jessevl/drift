/**
 * @file fitWidth.ts
 * @description The column width that fits its longest line of text, within sensible bounds. About 8 pixels a character is the editor's 14px text, plus the cell padding.
 * Used by: the column menu ("Fit to text").
 */
import type { TableElement } from '../types';

const MIN_WIDTH = 80;
const MAX_WIDTH = 480;
const CHARACTER_WIDTH = 8;
const PADDING = 28;

export function fitWidth(table: TableElement | null, columnIndex: number): number {
  const longest = (table?.children ?? []).reduce<number>((max, row) => {
    const cell = (row as { children?: unknown[] }).children?.[columnIndex] as { children?: { text?: string }[] } | undefined;
    const text = (cell?.children ?? []).map((t) => t.text ?? '').join('');
    return Math.max(max, ...text.split('\n').map((line) => line.length));
  }, 0);
  return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, longest * CHARACTER_WIDTH + PADDING));
}
