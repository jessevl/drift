/**
 * @file duplicateCountStore.ts
 * @description The number of duplicate groups the Duplicates view last counted, so the Photos pane's row follows what the view says (the server's figure for the row is cached and lags behind a Keep). Null until the view has counted.
 * Used by: useDuplicates (writes), usePhotosCounts (reads).
 */
import { create } from 'zustand';

interface DuplicateCountState {
  groups: number | null;
  set: (groups: number) => void;
}

export const useDuplicateCountStore = create<DuplicateCountState>()((set) => ({
  groups: null,
  set: (groups) => set({ groups }),
}));
