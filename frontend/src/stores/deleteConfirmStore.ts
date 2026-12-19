/**
 * @file deleteConfirmStore.ts
 * @description Confirmations for the deletions that cannot be undone: emptying the trash and deleting items from it for good. (Deleting to the trash needs none: it shows an Undo toast.)
 * Ported from planneer@a73f6b2:frontend/src/stores/deleteConfirmStore.ts
 *
 * A delete always takes the subtree.
 * Usage: call `requestDelete` with the count and a callback; `ConfirmDeleteModal`, rendered once by the shell, asks and runs it.
 * Used by: the trash view, ConfirmDeleteModal.
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';

interface DeleteConfirmState {
  isOpen: boolean;
  /** Items that will be deleted for good; 0 when the whole trash is emptied. */
  count: number;
  /** The name of the single item, shown in the question. */
  name: string;
  onConfirm: (() => void) | null;
  requestDelete: (options: { count: number; name?: string; onConfirm: () => void }) => void;
  confirm: () => void;
  cancel: () => void;
}

export const useDeleteConfirmStore = create<DeleteConfirmState>()(
  devtools(
    (set, get) => ({
      isOpen: false,
      count: 0,
      name: '',
      onConfirm: null,
      requestDelete: ({ count, name = '', onConfirm }) => set({ isOpen: true, count, name, onConfirm }, false, 'requestDelete'),
      confirm: () => {
        get().onConfirm?.();
        set({ isOpen: false, onConfirm: null }, false, 'confirm');
      },
      cancel: () => set({ isOpen: false, onConfirm: null }, false, 'cancel'),
    }),
    { name: 'DeleteConfirmStore' },
  ),
);
