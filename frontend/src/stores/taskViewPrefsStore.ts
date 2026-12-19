/**
 * @file taskViewPrefsStore.ts
 * @description How the landing views (Inbox, Today, Upcoming, All tasks) are presented: mode, grouping, sort, filters and whether completed tasks show, remembered per view on this device under `drift-task-view-prefs`. A task list keeps its own presentation in its document; these views have no file to hold one.
 * Based on planneer@a73f6b2:frontend/src/stores/navigationStore.ts (viewPreferences, taskFilterOptions)
 *
 * Used by: the tasks landing.
 */
import { create } from 'zustand';
import { devtools, persist } from 'zustand/middleware';
import { readTaskListSettings, type LandingFilter, type TaskView } from '@/features/tasks/viewConfig';

interface TaskViewPrefsState {
  /** What the user changed, per view; the rest is the view's default. */
  byFilter: Partial<Record<LandingFilter, Partial<TaskView>>>;
  update: (filter: LandingFilter, patch: Partial<TaskView>) => void;
  reset: (filter: LandingFilter) => void;
}

export const useTaskViewPrefsStore = create<TaskViewPrefsState>()(
  devtools(
    persist(
      (set) => ({
        byFilter: {},
        update: (filter, patch) => set((s) => ({ byFilter: { ...s.byFilter, [filter]: { ...s.byFilter[filter], ...patch } } }), false, 'update'),
        reset: (filter) =>
          set(
            (s) => ({ byFilter: Object.fromEntries(Object.entries(s.byFilter).filter(([key]) => key !== filter)) }),
            false,
            'reset',
          ),
      }),
      {
        name: 'drift-task-view-prefs',
        version: 1,
        // Whatever is in storage is read defensively, field by field.
        merge: (persisted, current) => {
          const stored = (persisted as { byFilter?: Record<string, unknown> } | undefined)?.byFilter ?? {};
          const byFilter: TaskViewPrefsState['byFilter'] = {};
          for (const key of ['inbox', 'today', 'upcoming', 'all'] as const) if (stored[key] !== undefined) byFilter[key] = readTaskListSettings(stored[key]);
          return { ...current, byFilter };
        },
      },
    ),
    { name: 'TaskViewPrefsStore' },
  ),
);
