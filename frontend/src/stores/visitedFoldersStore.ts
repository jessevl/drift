/**
 * @file visitedFoldersStore.ts
 * @description Folders the user has opened that this device does not sync (folders with only files), with their ancestors, so the breadcrumb can name them. The Drive stage fetches the chain when it opens such a folder.
 * Used by: the Drive stage (fills it), the pill header (reads it).
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import type { Item } from '@/items/types';

interface VisitedFoldersState {
  byId: Record<string, Item>;
  add: (items: readonly Item[]) => void;
  reset: () => void;
}

export const useVisitedFoldersStore = create<VisitedFoldersState>()(
  devtools(
    (set) => ({
      byId: {},
      add: (items) => set((s) => ({ byId: { ...s.byId, ...Object.fromEntries(items.map((item) => [item.id, item])) } }), false, 'add'),
      reset: () => set({ byId: {} }, false, 'reset'),
    }),
    { name: 'VisitedFoldersStore' },
  ),
);
