/**
 * @file pasteChip.ts
 * @description Remembers which tables were just made by pasting from a spreadsheet, so the table can offer "Make it a database" for its first ten seconds.
 * Used by: TablePlugin (marks a pasted table) and the Table element (shows the chip).
 *
 * Kept in memory on purpose: the offer is for the moment after the paste, and a reload or another device should not show it.
 */

/** How long the chip stays after a paste. */
export const PASTE_CHIP_MS = 10_000;

const pastedAt = new Map<string, number>();

/** Notes that the table with this element id was just pasted. */
export function markPasted(tableId: string, now = Date.now()): void {
  for (const [id, at] of pastedAt) if (now - at > PASTE_CHIP_MS) pastedAt.delete(id);
  pastedAt.set(tableId, now);
}

/** Milliseconds of the chip's window that are left for the table, or 0 when it was not just pasted. */
export function pasteChipRemaining(tableId: string, now = Date.now()): number {
  const at = pastedAt.get(tableId);
  return at === undefined ? 0 : Math.max(0, PASTE_CHIP_MS - (now - at));
}
