/**
 * @file pageOrder.ts
 * @description The manual order of pages among their siblings: where a dragged page lands, and which `order` values must be written for it. Pure, so the rules are tested without a tree.
 *
 * Siblings sort by `order`, then by name, and the default `order` is 0 for all of them. Moving a page writes only its own value when there is a gap to put it in
 * (the middle of two neighbours, or a step past an end); when there is none (equal or adjacent values) the moved page and only the siblings it pushed past are renumbered in steps of 1024; siblings already in place are never written. Drive sorting never reads or writes this beyond the `order` sort itself.
 * Used by: the Pages pane (drag to reorder, Move up and Move down).
 */

/** The gap left between renumbered siblings, so later moves fit between two of them without writing the others. */
export const ORDER_STEP = 1024;

export type DropPosition = 'before' | 'after';

export interface OrderChange {
  id: string;
  order: number;
}

/**
 * The writes that put `movedId` before or after `targetId`.
 * `orderedIds` are the siblings in their current display order; `orderOf` gives each one's stored `order`.
 * Returns [] when nothing would move.
 */
export function reorderSiblings(orderedIds: readonly string[], orderOf: (id: string) => number, movedId: string, targetId: string, position: DropPosition): OrderChange[] {
  if (movedId === targetId || !orderedIds.includes(movedId) || !orderedIds.includes(targetId)) return [];
  const rest = orderedIds.filter((id) => id !== movedId);
  const at = rest.indexOf(targetId) + (position === 'after' ? 1 : 0);
  const next = [...rest.slice(0, at), movedId, ...rest.slice(at)];
  if (next.every((id, i) => id === orderedIds[i])) return [];

  const beforeId = at > 0 ? rest[at - 1] : undefined;
  const afterId = at < rest.length ? rest[at] : undefined;
  const lo = beforeId === undefined ? undefined : orderOf(beforeId);
  const hi = afterId === undefined ? undefined : orderOf(afterId);

  let order: number | null = null;
  if (lo !== undefined && hi !== undefined) {
    if (hi - lo >= 2) order = Math.floor((lo + hi) / 2);
  } else if (lo !== undefined) {
    order = lo + ORDER_STEP;
  } else if (hi !== undefined) {
    order = hi - ORDER_STEP;
  }
  if (order !== null) return order === orderOf(movedId) ? [] : [{ id: movedId, order }];

  // No room: walk the new order and keep every sibling whose value already sorts after the one before it, so only the moved page and
  // the siblings it pushed past are written (a neighbour that is already in place keeps its `updated`, and so its place in Recent).
  const changes: OrderChange[] = [];
  let previous: number | undefined;
  let previousKept = false;
  next.forEach((id, i) => {
    const current = orderOf(id);
    // Equal values sort by name, so a sibling that ties with an unmoved one before it keeps its place too.
    if (id !== movedId && (previous === undefined || current > previous || (current === previous && previousKept))) {
      previous = current;
      previousKept = true;
      return;
    }
    previousKept = false;
    const value = previous === undefined ? (next[i + 1] === undefined ? 0 : orderOf(next[i + 1] as string)) - ORDER_STEP : previous + ORDER_STEP;
    if (value !== current) changes.push({ id, order: value });
    previous = value;
  });
  return changes;
}

/** Where "Move up" or "Move down" puts a page: beside its neighbour in that direction, or null at the end of the list. */
export function stepTarget(orderedIds: readonly string[], id: string, direction: 'up' | 'down'): { targetId: string; position: DropPosition } | null {
  const index = orderedIds.indexOf(id);
  const targetId = orderedIds[direction === 'up' ? index - 1 : index + 1];
  if (index === -1 || targetId === undefined) return null;
  return { targetId, position: direction === 'up' ? 'before' : 'after' };
}
