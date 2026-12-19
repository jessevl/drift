/**
 * @file openedKinds.ts
 * @description Remembers the type and name of the items opened last on this device, so a view that opens before the workspace has loaded (a reload on a page, a tap right after the app starts) can draw its own skeleton at once instead of a generic "Loading…" and then change shape.
 * Used by: ItemView (reads and writes).
 */
import type { ItemType } from '@/items/types';

const KEY = 'drift-opened-kinds';
const KEEP = 12;

export interface OpenedKind {
  id: string;
  type: ItemType;
  name: string;
}

function read(): OpenedKind[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((entry): entry is OpenedKind => typeof entry?.id === 'string' && typeof entry?.type === 'string' && typeof entry?.name === 'string') : [];
  } catch {
    return [];
  }
}

/** What is remembered of the item, if it was opened lately on this device. */
export function openedKindOf(id: string): OpenedKind | undefined {
  return read().find((entry) => entry.id === id);
}

/** Notes that the item was opened (most recent first, a few kept). */
export function rememberOpened(entry: OpenedKind): void {
  try {
    const known = read();
    const first = known[0];
    if (first && first.id === entry.id && first.name === entry.name && first.type === entry.type) return;
    localStorage.setItem(KEY, JSON.stringify([entry, ...known.filter((other) => other.id !== entry.id)].slice(0, KEEP)));
  } catch {
    // Storage full or blocked: the skeleton is only a nicety.
  }
}
