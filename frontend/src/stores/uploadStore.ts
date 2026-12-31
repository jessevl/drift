/**
 * @file uploadStore.ts
 * @description What the upload tray shows: one task per file with its status and progress, whether the tray is collapsed, and the "apply to all" choice for name conflicts. The upload manager writes it; the tray, the conflict dialog and the drop overlay read it.
 *
 * Tasks are plain data. The `File` objects stay inside the manager, so a task can be rendered, compared and logged freely.
 * Used by: features/drive/upload.
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import type { ConflictMode } from '@/api/uploadsApi';

export type TaskStatus =
  | 'preparing' // waiting for its folders to exist
  | 'queued'
  | 'uploading'
  | 'paused'
  | 'offline' // waiting for the network
  | 'conflict' // the name is taken: waiting for the user's choice
  | 'done'
  | 'skipped'
  | 'failed'
  | 'cancelled';

/** Statuses after which a task no longer needs the network. */
export const FINISHED: ReadonlySet<TaskStatus> = new Set(['done', 'skipped', 'failed', 'cancelled']);

/** Why nothing is being sent although the user did not pause: the server does not answer, the session ended, or the storage is full. */
export type HoldReason = 'server' | 'signin' | 'full';

/** Files of this upload that finished before the page was reloaded; only their number is remembered. */
export interface EarlierUploads {
  done: number;
  skipped: number;
  bytes: number;
}

export const NOTHING_EARLIER: EarlierUploads = { done: 0, skipped: 0, bytes: 0 };

export interface UploadTask {
  id: string;
  workspace: string;
  /** The file's name as picked. */
  name: string;
  /** The folder the pick goes into ('' is the root) and the relative folder path below it ('' for a plain file). */
  rootParent: string;
  dir: string;
  /** The folder the file goes into; null until its folders exist. */
  parent: string | null;
  size: number;
  mime: string;
  /** Big files use the resumable endpoint, small ones are grouped into batch requests. */
  mode: 'tus' | 'batch';
  conflict: ConflictMode;
  status: TaskStatus;
  /** Bytes sent so far. */
  sent: number;
  /** The item the upload created or replaced. */
  itemId?: string;
  /** The name the server gave it (it may differ: "Name (2).ext"). */
  finalName?: string;
  /** What the server said when a package was stored as a plain file. */
  warning?: string;
  error?: string;
  /** The browser did not keep the file's bytes over a reload: only picking it again helps. */
  lost?: boolean;
  /** Nothing was sent, because Drive had this very file. */
  already?: boolean;
  /** It was sent before the page was reloaded, and only its answer was missed. */
  arrived?: boolean;
}

interface UploadState {
  tasks: Record<string, UploadTask>;
  /** Task ids in the order they were added. */
  order: string[];
  collapsed: boolean;
  /** Everything is paused by the user. */
  paused: boolean;
  hold: HoldReason | null;
  earlier: EarlierUploads;
  /** Picks and drops whose files are still being listed. */
  collecting: number;
  /** A conflict choice made with "apply to all"; later conflicts of this batch use it without asking. */
  sessionConflict: Exclude<ConflictMode, 'ask'> | null;

  add: (tasks: UploadTask[]) => void;
  patch: (updates: Record<string, Partial<UploadTask>>) => void;
  remove: (ids: readonly string[]) => void;
  clearFinished: () => void;
  setCollapsed: (collapsed: boolean) => void;
  setPaused: (paused: boolean) => void;
  setHold: (hold: HoldReason | null) => void;
  setEarlier: (earlier: EarlierUploads) => void;
  collect: (change: 1 | -1) => void;
  setSessionConflict: (choice: Exclude<ConflictMode, 'ask'> | null) => void;
  reset: () => void;
}

const initial = { tasks: {}, order: [], collapsed: false, paused: false, hold: null, earlier: NOTHING_EARLIER, collecting: 0, sessionConflict: null };

export const useUploadStore = create<UploadState>()(
  devtools(
    (set) => ({
      ...initial,
      add: (added) =>
        set(
          (s) => {
            const tasks = { ...s.tasks };
            for (const task of added) tasks[task.id] = task;
            return { tasks, order: [...s.order, ...added.map((t) => t.id)], collapsed: false };
          },
          false,
          'add',
        ),
      patch: (updates) =>
        set(
          (s) => {
            const tasks = { ...s.tasks };
            for (const [id, changes] of Object.entries(updates)) {
              const current = tasks[id];
              if (current) tasks[id] = { ...current, ...changes };
            }
            return { tasks };
          },
          false,
          'patch',
        ),
      remove: (ids) =>
        set(
          (s) => {
            const gone = new Set(ids);
            const tasks = { ...s.tasks };
            for (const id of gone) delete tasks[id];
            return { tasks, order: s.order.filter((id) => !gone.has(id)) };
          },
          false,
          'remove',
        ),
      clearFinished: () =>
        set(
          (s) => {
            const tasks: Record<string, UploadTask> = {};
            for (const [id, task] of Object.entries(s.tasks)) if (!FINISHED.has(task.status) || task.status === 'failed') tasks[id] = task;
            return { tasks, order: s.order.filter((id) => id in tasks), earlier: NOTHING_EARLIER };
          },
          false,
          'clearFinished',
        ),
      setCollapsed: (collapsed) => set({ collapsed }, false, 'setCollapsed'),
      setPaused: (paused) => set({ paused }, false, 'setPaused'),
      setHold: (hold) => set({ hold }, false, 'setHold'),
      setEarlier: (earlier) => set({ earlier }, false, 'setEarlier'),
      collect: (change) => set((s) => ({ collecting: Math.max(0, s.collecting + change), collapsed: change > 0 ? false : s.collapsed }), false, 'collect'),
      setSessionConflict: (sessionConflict) => set({ sessionConflict }, false, 'setSessionConflict'),
      reset: () => set(initial, false, 'reset'),
    }),
    { name: 'UploadStore' },
  ),
);
