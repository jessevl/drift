/**
 * @file remoteLeaveStore.ts
 * @description Tasks someone else just completed, while their row leaves the list: a tick that arrives from another device keeps its row for a moment, struck (with a small mark naming who did it, from the list's activity), then folds it away, the way a local tick does, so the row does not vanish at once. `holding` is the struck moment, `folding` the fold; then the task is dropped from here and the views hide it as a completed task.
 * Used by: the tasks store (marks a task when a change arrives that completes it), the task list views (keep the row while it leaves) and TaskRow (draws it).
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';

/** How long the struck row stays before it folds (about a local tick's 1.4 s). */
export const LEAVE_HOLD_MS = 1500;
/** The fold, as a local tick's (useCompletionFlow's FOLD_MS). */
export const LEAVE_FOLD_MS = 220;

export type LeavePhase = 'holding' | 'folding';

interface RemoteLeaveState {
  byTask: Record<string, LeavePhase>;
  /** A change from elsewhere completed the task: its row leaves over the next 1.7 s. */
  leave: (id: string) => void;
  /** Ends a leave at once (the task was reopened or deleted, or the store reset). */
  drop: (id: string) => void;
}

const timers = new Map<string, ReturnType<typeof setTimeout>[]>();

function clearTimers(id: string): void {
  for (const timer of timers.get(id) ?? []) clearTimeout(timer);
  timers.delete(id);
}

function without(byTask: Record<string, LeavePhase>, id: string): Record<string, LeavePhase> {
  const next = { ...byTask };
  delete next[id];
  return next;
}

export const useRemoteLeaveStore = create<RemoteLeaveState>()(
  devtools(
    (set, get) => ({
      byTask: {},
      leave: (id) => {
        clearTimers(id);
        set((s) => ({ byTask: { ...s.byTask, [id]: 'holding' } }), false, 'leave');
        timers.set(id, [
          setTimeout(() => set((s) => (s.byTask[id] ? { byTask: { ...s.byTask, [id]: 'folding' } } : s), false, 'fold'), LEAVE_HOLD_MS),
          setTimeout(() => get().drop(id), LEAVE_HOLD_MS + LEAVE_FOLD_MS),
        ]);
      },
      drop: (id) => {
        clearTimers(id);
        set((s) => (s.byTask[id] ? { byTask: without(s.byTask, id) } : s), false, 'drop');
      },
    }),
    { name: 'RemoteLeaveStore' },
  ),
);
