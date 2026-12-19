/**
 * @file keyboard.ts
 * @description Where an arrow key, Home or End moves the active item in a list or a grid of tiles. Pure, so it is tested without a browser.
 * Based on planneer@a73f6b2:frontend/src/components/layout/TreeSection.tsx (the arrow-key handling)
 *
 * Used by: ChildrenView's key handler.
 */

/**
 * The index the key moves to, or null when the key does not move. `columns` is the number of tiles in a row (1 for a
 * table or list, where left and right do nothing). Movement stops at the ends; Down on the last row goes to the last item.
 */
export function moveIndex(key: string, index: number, count: number, columns: number): number | null {
  if (count === 0) return null;
  if (index < 0) {
    // Nothing is active yet: any movement key lands on the first item (End on the last).
    if (key === 'End') return count - 1;
    return ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home'].includes(key) ? 0 : null;
  }
  const last = count - 1;
  switch (key) {
    case 'ArrowDown':
      return Math.min(index + columns, last);
    case 'ArrowUp':
      return Math.max(index - columns, 0);
    case 'ArrowRight':
      return columns > 1 ? Math.min(index + 1, last) : null;
    case 'ArrowLeft':
      return columns > 1 ? Math.max(index - 1, 0) : null;
    case 'Home':
      return 0;
    case 'End':
      return last;
    default:
      return null;
  }
}

/** Whether a key event comes from a text field, where the list's shortcuts must not run. */
export function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT';
}
