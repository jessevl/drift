/**
 * @file renameStore.ts
 * @description Which item is being renamed in place. Rows and tiles show a text field for that item; F2, the Rename action and creating a folder start it.
 * Used by: ChildrenView rows and tiles, the item actions.
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';

interface RenameState {
  renamingId: string | null;
  surface: RenameSurface;
  start: (id: string, surface?: RenameSurface) => void;
  stop: () => void;
}

export type RenameSurface = 'stage' | 'tree' | 'header' | 'sheet' | 'info';

/** Whether `id` is being renamed on `surface`: the sidebar tree and the stage both list an item, but only the one the rename started from shows the text field (the opened item's own header is a third surface, the phone's where-it-is sheet a fourth, the side panel's Info a fifth) (two fields would fight for focus and the first one's blur would end the rename). */
export const isRenamingOn = (id: string, surface: RenameSurface) => (s: RenameState) => s.renamingId === id && s.surface === surface;

export const useRenameStore = create<RenameState>()(
  devtools(
    (set) => ({
      renamingId: null,
      surface: 'stage',
      start: (renamingId, surface = 'stage') => set({ renamingId, surface }, false, 'start'),
      stop: () => set({ renamingId: null }, false, 'stop'),
    }),
    { name: 'RenameStore' },
  ),
);
