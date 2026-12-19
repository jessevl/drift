/**
 * @file taskKeyFocusStore.ts
 * @description The task row the keyboard is on (j/k, the arrows): the row draws a focus ring while its id is here. Kept in a store so only the two rows that change re-render.
 * Used by: useTaskKeys, TaskRow, the Anytime rows.
 */
import { create } from 'zustand';

interface TaskKeyFocusState {
  focusedId: string | null;
  setFocused: (id: string | null) => void;
}

export const useTaskKeyFocusStore = create<TaskKeyFocusState>((set) => ({
  focusedId: null,
  setFocused: (focusedId) => set({ focusedId }),
}));
