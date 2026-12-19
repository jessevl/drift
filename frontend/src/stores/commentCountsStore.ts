/**
 * @file commentCountsStore.ts
 * @description The open-comment counts of the records of each open base, for the small badge on grid rows and cards. Loaded when a base opens and again when its threads change (the realtime topic `comments/<baseId>`).
 * Used by: the base view (follow), the grid rows and the cards (the badge), the record panel's thread (refresh after a change).
 */
import { create } from 'zustand';
import { fetchCommentCounts, subscribeToComments } from '@/api/baseConnectedApi';

interface CommentCountsState {
  byBase: Record<string, Record<string, number>>;
  /** Every open base's counts by row id (row ids are unique across bases), so a row or card needs only its id. */
  byRow: Record<string, number>;
  refresh: (baseId: string) => Promise<void>;
  /** Loads the counts and follows the base's threads; returns the unsubscribe. */
  follow: (baseId: string) => () => void;
}

export const useCommentCountsStore = create<CommentCountsState>()((set, get) => ({
  byBase: {},
  byRow: {},
  refresh: async (baseId) => {
    try {
      const counts = await fetchCommentCounts(baseId);
      set((s) => {
        const byBase = { ...s.byBase, [baseId]: counts };
        return { byBase, byRow: Object.assign({}, ...Object.values(byBase)) as Record<string, number> };
      });
    } catch {
      // Offline: badges keep their last counts.
    }
  },
  follow: (baseId) => {
    void get().refresh(baseId);
    return subscribeToComments(baseId, () => void get().refresh(baseId));
  },
}));

/** The open-comment count of one record (0 when none or unknown). */
export const selectCommentCount = (rowId: string) => (state: CommentCountsState): number => state.byRow[rowId] ?? 0;
