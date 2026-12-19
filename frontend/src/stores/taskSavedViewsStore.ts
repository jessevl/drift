/**
 * @file taskSavedViewsStore.ts
 * @description Saved views of the landing views, and the two every person starts with ("Due this week", "Waiting on me"): a named filter (with its grouping, sort and display) over Inbox, Upcoming or All tasks, listed in the Tasks pane. They live in `users.preferences.taskViews` on the server, so they follow the person to other devices; this device keeps a copy (`drift-task-saved-views`) that applies at once and when the server cannot be reached. A task list keeps its own saved views in its document instead. The two starting views are put first once per person (`users.preferences.taskViewsSeeded`), so a view the person removed stays removed.
 * Used by: the Tasks pane, the Tasks landing and its chip row, the workspace sync (loads it).
 */
import { create } from 'zustand';
import { devtools, persist } from 'zustand/middleware';
import { fetchUserPref, saveUserPref } from '@/api/userPrefsApi';
import { ASSIGNEE_ME, DEFAULT_TASK_FILTER_OPTIONS, newSavedViewId, readTaskListSettings, type LandingFilter, type TaskView, LANDING_DEFAULTS, resolveTaskView } from '@/features/tasks/viewConfig';

/** A saved landing view: where it looks (`base`) and how it is presented. */
export interface SavedLandingView {
  id: string;
  name: string;
  base: LandingFilter;
  view: TaskView;
}

/** The key of `users.preferences` that says the starting views were already given to this person. */
const SEEDED_KEY = 'taskViewsSeeded';

/**
 * The views every person starts with, over All tasks. They filter by "me" (never a user id) and by the current week, so
 * they mean the same for each person and in each workspace.
 */
export function startingViews(): SavedLandingView[] {
  const base = { ...LANDING_DEFAULTS.all, sortBy: 'date', sortDirection: 'asc' } as const;
  return [
    { id: 'start-due-this-week', name: 'Due this week', base: 'all', view: { ...base, groupBy: 'none', filters: { ...DEFAULT_TASK_FILTER_OPTIONS, dueDateFilter: 'this_week' } } },
    { id: 'start-waiting-on-me', name: 'Waiting on me', base: 'all', view: { ...base, filters: { ...DEFAULT_TASK_FILTER_OPTIONS, assignees: [ASSIGNEE_ME] } } },
  ];
}

const BASES: readonly LandingFilter[] = ['inbox', 'upcoming', 'all'];

interface SavedViewsState {
  views: SavedLandingView[];
  /** A change this device has not yet got to the server. It is kept with the copy, so a reload right after a save still pushes it and a stale server copy cannot win. */
  dirty: boolean;
  /** Saves the presentation under a name and returns the new view. */
  add: (name: string, base: LandingFilter, view: TaskView) => SavedLandingView;
  /** Puts a deleted view back where it was (Undo). */
  restore: (view: SavedLandingView, index: number) => void;
  rename: (id: string, name: string) => void;
  /** Changes the presentation of a saved view (what the chips edit). */
  update: (id: string, patch: Partial<TaskView>) => void;
  remove: (id: string) => void;
  load: () => Promise<void>;
  /** Sends a change that is waiting for its timer now (the page is going away or hidden). */
  flush: () => void;
}

let pushTimer: ReturnType<typeof setTimeout> | undefined;
let revision = 0;
type Get = () => SavedViewsState;
type SetViews = (partial: Partial<SavedViewsState>, replace: false, name: string) => void;

/** Sends the views now; `dirty` is cleared only if nothing changed while it was in flight. */
async function pushNow(get: Get, set: SetViews): Promise<void> {
  clearTimeout(pushTimer);
  pushTimer = undefined;
  const sent = revision;
  try {
    await saveUserPref('taskViews', get().views);
    if (sent === revision) set({ dirty: false }, false, 'pushed');
  } catch {
    // Offline: `dirty` stays, and the next load or change sends it.
  }
}

function pushSoon(get: Get, set: SetViews): void {
  revision += 1;
  set({ dirty: true }, false, 'dirty');
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => void pushNow(get, set), 800);
}

/** Reads stored views of unknown shape; whatever is not understood is dropped. */
export function readSavedLandingViews(value: unknown): SavedLandingView[] {
  if (!Array.isArray(value)) return [];
  const out: SavedLandingView[] = [];
  for (const raw of value) {
    if (typeof raw !== 'object' || raw === null) continue;
    const r = raw as Record<string, unknown>;
    if (typeof r.id !== 'string' || typeof r.name !== 'string') continue;
    const base = BASES.find((b) => b === r.base) ?? 'all';
    out.push({ id: r.id, name: r.name, base, view: resolveTaskView(readTaskListSettings(r.view), LANDING_DEFAULTS[base]) });
  }
  return out;
}

export const useTaskSavedViewsStore = create<SavedViewsState>()(
  devtools(
    persist(
      (set, get) => ({
        views: [],
        dirty: false,
        add: (name, base, view) => {
          const saved: SavedLandingView = { id: newSavedViewId(), name, base, view };
          set((s) => ({ views: [...s.views, saved] }), false, 'add');
          pushSoon(get, set);
          return saved;
        },
        restore: (view, index) => {
          set((s) => ({ views: [...s.views.slice(0, index), view, ...s.views.slice(index)] }), false, 'restore');
          pushSoon(get, set);
        },
        rename: (id, name) => {
          set((s) => ({ views: s.views.map((v) => (v.id === id ? { ...v, name } : v)) }), false, 'rename');
          pushSoon(get, set);
        },
        update: (id, patch) => {
          set((s) => ({ views: s.views.map((v) => (v.id === id ? { ...v, view: { ...v.view, ...patch } } : v)) }), false, 'update');
          pushSoon(get, set);
        },
        remove: (id) => {
          set((s) => ({ views: s.views.filter((v) => v.id !== id) }), false, 'remove');
          pushSoon(get, set);
        },
        flush: () => {
          if (get().dirty) void pushNow(get, set);
        },
        load: async () => {
          try {
            const [saved, seeded] = await Promise.all([fetchUserPref('taskViews'), fetchUserPref(SEEDED_KEY)]);
            // Nothing on the server yet: this device's views become the person's.
            // A change of this device that never got to the server is newer than the server's copy: it wins.
            const pending = get().dirty;
            let views = saved === null || pending ? get().views : readSavedLandingViews(saved);
            if (seeded === null) {
              // The first time for this person: the starting views go first, once (a removed one is not brought back).
              const have = new Set(views.map((v) => v.id));
              views = [...startingViews().filter((v) => !have.has(v.id)), ...views];
              set({ views }, false, 'seed');
              // The views first, then the flag: a reload in between must not leave the flag set without the views.
              pushSoon(get, set);
              await pushNow(get, set);
              await saveUserPref(SEEDED_KEY, 1);
              return;
            }
            set({ views }, false, 'load');
            if ((saved === null && views.length > 0) || pending) pushSoon(get, set);
          } catch {
            // Offline: the device copy stands.
          }
        },
      }),
      {
        name: 'drift-task-saved-views',
        version: 1,
        partialize: (s) => ({ views: s.views, dirty: s.dirty }),
        merge: (persisted, current) => {
          const stored = persisted as { views?: unknown; dirty?: unknown } | undefined;
          return { ...current, views: readSavedLandingViews(stored?.views), dirty: stored?.dirty === true };
        },
      },
    ),
    { name: 'TaskSavedViewsStore' },
  ),
);

/** Flushes pending view writes when the page is hidden or closed (a view saved less than a second before a reload). */
if (typeof window !== 'undefined') {
  const flush = () => useTaskSavedViewsStore.getState().flush();
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
}
