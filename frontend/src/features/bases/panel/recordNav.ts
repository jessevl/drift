/**
 * @file recordNav.ts
 * @description Walking the records of the open view from the side panel: where the open record sits ("4 of 10"), the record before or after it (the arrow keys stop at the ends), and the keys that count as walking.
 * Used by: the record panel.
 */
import type { BaseRow } from '@/items/bases/types';

export interface RecordPosition {
  /** 1-based, as it reads. */
  place: number;
  total: number;
}

/** Where the open record sits among the rows shown, or null when it is not among them (filtered out after an edit). */
export function recordPosition(rows: readonly Pick<BaseRow, 'id'>[], openId: string): RecordPosition | null {
  const index = rows.findIndex((row) => row.id === openId);
  return index < 0 ? null : { place: index + 1, total: rows.length };
}

/** The id of the record `delta` places from the open one; the open one itself at either end, null when it is not in the list. */
export function neighbourId(rows: readonly Pick<BaseRow, 'id'>[], openId: string, delta: 1 | -1): string | null {
  const index = rows.findIndex((row) => row.id === openId);
  if (index < 0) return null;
  const next = rows[Math.min(rows.length - 1, Math.max(0, index + delta))];
  return next?.id ?? null;
}

/** Whether a key press in the panel walks the records: the vertical arrows, unless the person is typing or choosing in a control. */
export function walksRecords(key: string, target: EventTarget | null): -1 | 1 | 0 {
  if (key !== 'ArrowUp' && key !== 'ArrowDown') return 0;
  if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select, [role="listbox"], [role="combobox"], [role="menu"]') !== null)) return 0;
  return key === 'ArrowDown' ? 1 : -1;
}
