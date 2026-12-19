/**
 * @file draftNameStore.ts
 * @description The name being typed into a page's title, before it is committed: the breadcrumb and the tree read it so a rename shows while typing, not only on Enter. Nothing here is saved or synced; the title commits through `renameItem` on Enter or blur and clears its draft.
 * Used by: PageTitle (writes), the breadcrumb and the tree (read).
 */
import { create } from 'zustand';

interface DraftNameState {
  /** Item id to the full file name being typed. */
  byId: Record<string, string>;
  set: (id: string, name: string) => void;
  clear: (id: string) => void;
}

export const useDraftNameStore = create<DraftNameState>((set) => ({
  byId: {},
  set: (id, name) => set((s) => (s.byId[id] === name ? s : { byId: { ...s.byId, [id]: name } })),
  clear: (id) =>
    set((s) => {
      if (!(id in s.byId)) return s;
      const rest = { ...s.byId };
      delete rest[id];
      return { byId: rest };
    }),
}));

/** The name to draw for an item: its draft while the title is being typed in, else its own. */
export function useDraftName(id: string | undefined, name: string): string {
  return useDraftNameStore((s) => (id !== undefined ? s.byId[id] : undefined)) ?? name;
}
