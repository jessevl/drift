/**
 * @file photoFavoritesStore.ts
 * @description Announces that photos or videos were favorited (+1) or unfavorited (-1), so the Photos pane's Favorites row follows the heart at once instead of at the next navigation. Each shift carries a sequence number so two equal shifts in a row are both seen.
 * Used by: itemStateStore (writes, with the optimistic star and its undo), usePhotosCounts (reads).
 */
import { create } from 'zustand';

interface PhotoFavoritesState {
  seq: number;
  shift: number;
  /** Adds n (negative removes) to the Favorites figure. */
  move: (n: number) => void;
}

export const usePhotoFavoritesStore = create<PhotoFavoritesState>()((set) => ({
  seq: 0,
  shift: 0,
  move: (n) => set((s) => ({ seq: s.seq + 1, shift: n })),
}));
