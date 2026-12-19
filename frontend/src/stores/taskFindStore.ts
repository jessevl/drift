/**
 * @file taskFindStore.ts
 * @description The words typed in the Tasks views' find field. Local to Tasks and to this visit: the field clears itself when its view goes away, and nothing is saved or synced.
 * Used by: the find field (TaskFindField), the task collection and the Today agenda (they filter by it).
 */
import { create } from 'zustand';

interface TaskFindState {
  query: string;
  setQuery: (query: string) => void;
}

export const useTaskFindStore = create<TaskFindState>((set) => ({
  query: '',
  setQuery: (query) => set({ query }),
}));
