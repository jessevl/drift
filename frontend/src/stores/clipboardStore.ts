/**
 * @file clipboardStore.ts
 * @description The items cut or copied with Cmd+X / Cmd+C, waiting to be pasted into a folder with Cmd+V.
 *
 * The items are kept whole (not just their ids): the folder they were cut in may no longer be listed when they are pasted. In memory only: a paste after a reload does nothing, and a cut that is never pasted leaves its items where they are.
 * Used by: the item shortcuts.
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import type { Item } from '@/items/types';

export type ClipboardMode = 'copy' | 'cut';

interface ClipboardState {
  items: Item[];
  mode: ClipboardMode;
  set: (items: Item[], mode: ClipboardMode) => void;
  clear: () => void;
}

export const useClipboardStore = create<ClipboardState>()(
  devtools(
    (set) => ({
      items: [],
      mode: 'copy',
      set: (items, mode) => set({ items, mode }, false, 'set'),
      clear: () => set({ items: [] }, false, 'clear'),
    }),
    { name: 'ClipboardStore' },
  ),
);
