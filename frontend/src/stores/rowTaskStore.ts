/**
 * @file rowTaskStore.ts
 * @description "Create task" asked for from a base row's menu: the record panel that opens for that row shows its task form at once.
 * Used by: the grid's row menu (ask), the record panel's tasks section (take).
 */
import { create } from 'zustand';

interface RowTaskState {
  /** The row whose record panel should open its "Create task" form, or null. */
  pending: string | null;
  ask: (rowId: string) => void;
  /** Takes the request for the row if there is one, clearing it. */
  take: (rowId: string) => boolean;
}

export const useRowTaskStore = create<RowTaskState>()((set, get) => ({
  pending: null,
  ask: (rowId) => set({ pending: rowId }),
  take: (rowId) => {
    if (get().pending !== rowId) return false;
    set({ pending: null });
    return true;
  },
}));
