/**
 * @file dragStore.ts
 * @description The item drag in progress: what is dragged, where it hovers, and whether dropping there is allowed. Shared by rows, tiles, tree rows and breadcrumb crumbs, which are all drop targets, and by the hint that says what a drop would do.
 * Based on planneer@a73f6b2:frontend/src/hooks/useTreeDragAndDrop.ts
 *
 * A drag crosses components (a row onto a tree item or a crumb) and the view
 * itself can change while it goes on (hovering over a folder opens it), so it lives in a store.
 * Used by: items/dnd, DropHint.
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import type { Item } from '@/items/types';

/** Why a drop is not allowed. */
export type DropRefusal = 'self' | 'descendant' | 'type' | 'same-folder' | 'system' | 'photos-only' | 'smart-album';

export interface DragTarget {
  /** The folder id, or '' for the workspace root. */
  id: string;
  name: string;
  /** Null when dropping is allowed. */
  refusal: DropRefusal | null;
  /** Files from outside the browser would be uploaded into this folder. */
  upload?: boolean;
  /** The drop adds references (photos to an album) instead of moving the items into the target. */
  reference?: boolean;
  /** The sentence the drop hint shows when the drop is allowed, instead of the move or add wording ("Make an album of 3 photos"). */
  hint?: string;
}

interface DragState {
  /** The dragged items, as they were when the drag started. */
  items: Item[];
  /** Alt is held: the drop copies. */
  copy: boolean;
  target: DragTarget | null;
  /** Files from outside the browser are being dragged over the window. */
  external: boolean;

  start: (items: Item[]) => void;
  setCopy: (copy: boolean) => void;
  setTarget: (target: DragTarget | null) => void;
  setExternal: (external: boolean) => void;
  end: () => void;
}

export const useDragStore = create<DragState>()(
  devtools(
    (set) => ({
      items: [],
      copy: false,
      target: null,
      external: false,
      start: (items) => set({ items, copy: false, target: null }, false, 'start'),
      setCopy: (copy) => set((s) => (s.copy === copy ? s : { copy }), false, 'setCopy'),
      setTarget: (target) =>
        set((s) => (s.target?.id === target?.id && s.target?.refusal === target?.refusal && s.target?.upload === target?.upload && s.target?.reference === target?.reference ? s : { target }), false, 'setTarget'),
      setExternal: (external) => set((s) => (s.external === external ? s : { external }), false, 'setExternal'),
      end: () => set({ items: [], copy: false, target: null, external: false }, false, 'end'),
    }),
    { name: 'DragStore' },
  ),
);

/** Whether an item drag is in progress. */
export const selectIsDragging = (state: DragState): boolean => state.items.length > 0;
