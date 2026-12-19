/**
 * @file taskChangesStore.ts
 * @description Which tasks of the open list someone else changed since this person last had the list open: task id to the name of the person ("changed by Sam"). The line under a list's title reads the activity feed and fills it; the rows show a quiet marker; opening a task, or leaving the list, clears it. When the list was last open is kept on this device (`drift-task-list-seen`).
 * Used by: ListActivityLine (fills it), TaskMeta (shows it), the task panel (clears a task).
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import dayjs from 'dayjs';
import type { ActivityEntry } from '@/api/homeApi';

const SEEN_KEY = 'drift-task-list-seen';
/** A list that was never opened here is read as seen this long ago, so the last day's changes show. */
const FIRST_LOOK_HOURS = 24;

function readSeen(): Record<string, string> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '{}');
    return typeof raw === 'object' && raw !== null ? (raw as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** When the list was last open on this device (an ISO time), or a day ago for a list never opened. */
export function listSeenAt(listId: string): string {
  return readSeen()[listId] ?? dayjs().subtract(FIRST_LOOK_HOURS, 'hour').toISOString();
}

/** Records that the list was looked at now. */
export function markListSeen(listId: string, at = new Date().toISOString()): void {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify({ ...readSeen(), [listId]: at }));
  } catch {
    // Storage full or blocked: the markers just come back next time.
  }
}

/** The tasks other people changed after `since`, each with the name of whoever did it last (the feed is newest first). */
export function changedByOthers(entries: readonly ActivityEntry[], me: string | undefined, since: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const entry of entries) {
    const task = entry.data?.task;
    if (!task || entry.actor === me || out[task] !== undefined || !dayjs(entry.created).isAfter(since)) continue;
    out[task] = entry.actorName || 'Someone';
  }
  return out;
}

interface ChangesState {
  byTask: Record<string, string>;
  set: (byTask: Record<string, string>) => void;
  clearTask: (id: string) => void;
  clear: () => void;
}

export const useTaskChangesStore = create<ChangesState>()(
  devtools(
    (set) => ({
      byTask: {},
      set: (byTask) => set({ byTask }, false, 'set'),
      clearTask: (id) =>
        set((s) => {
          if (s.byTask[id] === undefined) return s;
          return { byTask: Object.fromEntries(Object.entries(s.byTask).filter(([key]) => key !== id)) };
        }, false, 'clearTask'),
      clear: () => set({ byTask: {} }, false, 'clear'),
    }),
    { name: 'TaskChangesStore' },
  ),
);
