/**
 * @file reorder.ts
 * @description The arithmetic of dragging a task to a new place in its group: whether the pointer is in the upper or lower half of the row it is over, and the list of ids after the drop.
 * Based on planneer@a73f6b2:frontend/src/hooks/useDragAndDrop.ts (computeRowDropPosition, computeReorderedIds)
 *
 * Used by: the task list and the board.
 */
import type { DragEvent } from 'react';

export type DropPosition = 'before' | 'after';

/** Upper half of the row is before it, lower half after. */
export function rowDropPosition(event: Pick<DragEvent, 'clientY' | 'currentTarget'>): DropPosition {
  const rect = event.currentTarget instanceof HTMLElement ? event.currentTarget.getBoundingClientRect() : null;
  if (!rect) return 'after';
  return event.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
}

/** The ids with `dragged` moved next to `target`. Unknown ids leave the order as it was. */
export function reorderedIds(ids: readonly string[], dragged: string, target: string, position: DropPosition): string[] {
  if (dragged === target || !ids.includes(dragged) || !ids.includes(target)) return [...ids];
  const without = ids.filter((id) => id !== dragged);
  const at = without.indexOf(target) + (position === 'after' ? 1 : 0);
  return [...without.slice(0, at), dragged, ...without.slice(at)];
}
