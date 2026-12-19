/**
 * @file anytimeFold.ts
 * @description How many Anytime rows Today shows on a phone before a "Show N more" row, and the person's choice to see them all, held for the day it was made (localStorage `drift-anytime-open` keeps that day): a long Anytime list must not push the hours, where the timed tasks are, three screens down.
 * Used by: the Anytime column.
 */

/** The rows a phone shows before the "Show N more" row. */
export const FOLDED_ROWS = 5;

const KEY = 'drift-anytime-open';

/** Whether the person opened the whole list today. */
export function anytimeOpenOn(day: string): boolean {
  try {
    return localStorage.getItem(KEY) === day;
  } catch {
    return false;
  }
}

/** Remembers that the whole list is open, for the rest of `day`. */
export function openAnytimeOn(day: string): void {
  try {
    localStorage.setItem(KEY, day);
  } catch {
    // Private mode: the choice holds until the view closes.
  }
}

/** The rows to draw and how many wait behind "Show N more" (one hidden row is not worth a row of its own: all are drawn). */
export function foldedRows<T>(rows: readonly T[], fold: boolean): { shown: readonly T[]; hidden: number } {
  if (!fold || rows.length <= FOLDED_ROWS + 1) return { shown: rows, hidden: 0 };
  return { shown: rows.slice(0, FOLDED_ROWS), hidden: rows.length - FOLDED_ROWS };
}
