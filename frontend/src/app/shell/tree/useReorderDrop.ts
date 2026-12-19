/**
 * @file useReorderDrop.ts
 * @description Splits a tree row's drop into zones: dropping a sibling on the top or bottom quarter reorders it before or after the row; the middle keeps the row's own drop (move into). Anything that is not a sibling falls through to the row's own handlers.
 * Based on planneer@a73f6b2:frontend/src/hooks/useTreeDragAndDrop.ts (the reorder zones)
 *
 * Used by: Tree rows with `reorder`.
 */
import { useState, type DragEvent } from 'react';
import { hasLeftContainer } from '@/items/dnd/dragUtils';
import { useDragStore } from '@/stores/dragStore';
import type { DropTargetProps } from '@/items/dnd/useItemDnd';
import type { TreeRowData } from './treeKeys';

export type ReorderZone = 'before' | 'after';

/** The zone of the pointer in a row: the top quarter, the bottom quarter, or the middle (null). */
export function zoneOf(offsetY: number, height: number): ReorderZone | null {
  if (height <= 0) return null;
  const ratio = offsetY / height;
  if (ratio < 0.25) return 'before';
  if (ratio > 0.75) return 'after';
  return null;
}

/** The dragged page when it is a sibling of the row (and not the row itself), else null. */
function draggedSibling(reorder: NonNullable<TreeRowData['reorder']>): string | null {
  const items = useDragStore.getState().items;
  const only = items.length === 1 ? items[0] : undefined;
  return only && only.id !== reorder.id && reorder.siblingIds.includes(only.id) ? only.id : null;
}

/** Drop handlers for a row: reorder in the edge zones, `fallback` elsewhere. */
export function useReorderDrop(reorder: TreeRowData['reorder'], fallback: DropTargetProps | null): { zone: ReorderZone | null; handlers: DropTargetProps } {
  const [zone, setZone] = useState<ReorderZone | null>(null);

  const edgeOf = (event: DragEvent): ReorderZone | null => {
    if (!reorder || !draggedSibling(reorder)) return null;
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    return zoneOf(event.clientY - rect.top, rect.height);
  };

  const over = (event: DragEvent) => {
    const edge = edgeOf(event);
    if (!edge) {
      setZone(null);
      fallback?.onDragOver(event);
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    // The row is not a move-into target while its edge is hovered.
    useDragStore.getState().setTarget(null);
    setZone(edge);
  };

  return {
    zone,
    handlers: {
      onDragEnter: over,
      onDragOver: over,
      onDragLeave: (event) => {
        // Moving onto the row's icon or label fires a dragleave on the row, after the dragenter of the child: clearing the zone
        // there would erase the line the drag has just drawn until the next dragover.
        if (hasLeftContainer(event)) setZone(null);
        fallback?.onDragLeave(event);
      },
      onDrop: (event) => {
        const edge = edgeOf(event);
        const moved = reorder ? draggedSibling(reorder) : null;
        setZone(null);
        if (!edge || !moved || !reorder) {
          fallback?.onDrop(event);
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        useDragStore.getState().end();
        reorder.onReorder(moved, reorder.id, edge);
      },
    },
  };
}
