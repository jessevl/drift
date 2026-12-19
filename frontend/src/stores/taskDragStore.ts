/**
 * @file taskDragStore.ts
 * @description The task drag in progress: which tasks are dragged, and the list (a row in the Tasks pane) they hover over. A task drag is kept apart from an item drag because it moves a task between lists rather than an item between folders.
 * Based on planneer@a73f6b2:frontend/src/hooks/dragUtils.ts
 *
 * Used by: the task rows and cards (sources), the Tasks pane's list rows (targets).
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';

interface TaskDragState {
  /** The dragged tasks. */
  ids: string[];
  /** The list the pointer is over, if it is a place the tasks can go. */
  overList: string | null;
  start: (ids: string[]) => void;
  setOverList: (list: string | null) => void;
  end: () => void;
}

export const useTaskDragStore = create<TaskDragState>()(
  devtools(
    (set) => ({
      ids: [],
      overList: null,
      start: (ids) => set({ ids, overList: null }, false, 'start'),
      setOverList: (overList) => set((s) => (s.overList === overList ? s : { overList }), false, 'setOverList'),
      end: () => set({ ids: [], overList: null }, false, 'end'),
    }),
    { name: 'TaskDragStore' },
  ),
);

/** The data type a task drag carries, so a drop target can tell it from an item or file drag. */
export const TASKS_DRAG_TYPE = 'application/x-drift-tasks';
