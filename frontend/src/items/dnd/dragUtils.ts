/**
 * @file dragUtils.ts
 * @description Low-level helpers for native HTML5 drag-and-drop: keep text from being selected while dragging, tell whether the pointer has left a drop target, and recognize files dragged in from outside the browser.
 * Ported from planneer@a73f6b2:frontend/src/hooks/dragUtils.ts
 *
 * Only the functions the item drag-and-drop uses were ported; the array reordering and tree helpers served the old
 * trees and lists.
 * Used by: useItemDrag, useDropTarget, DropHint.
 */
import { useEffect } from 'react';

/** Disables text selection while a drag is active. */
export function usePreventSelectionDuringDrag(isDragging: boolean): void {
  useEffect(() => {
    if (!isDragging) return;
    const preventSelection = (e: Event) => e.preventDefault();
    document.body.style.userSelect = 'none';
    document.addEventListener('selectstart', preventSelection);
    return () => {
      document.body.style.userSelect = '';
      document.removeEventListener('selectstart', preventSelection);
    };
  }, [isDragging]);
}

/**
 * Whether the pointer has left a drop target. A `dragleave` also fires when the pointer moves onto a child of the target,
 * so the position is compared with the target's box instead.
 */
export function hasLeftContainer(e: React.DragEvent): boolean {
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
  const { clientX: x, clientY: y } = e;
  return x <= rect.left || x >= rect.right || y <= rect.top || y >= rect.bottom;
}

/** Whether the drag carries files from outside the browser. (`getData` is protected while dragging; `types` is not.) */
export function isFileDrag(e: { dataTransfer: DataTransfer | null }): boolean {
  return Array.from(e.dataTransfer?.types ?? []).includes('Files');
}

/** The data type that marks a drag of Drift items. */
export const ITEMS_DRAG_TYPE = 'application/x-drift-items';
