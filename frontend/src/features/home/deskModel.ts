/**
 * @file deskModel.ts
 * @description What Home's desk shows of the day, from the workspace: the open tasks due today and the overdue ones (cards on the board), the tasks done today (sheets in the tray), today's journal page and the streak, the kind of the item you last worked on (the laptop's screen), an unread release (the parcel) and the sync state (the boat on the sea). `homeDeskModel` is pure, so it is tested; `useHomeDesk` reads the stores.
 * Used by: the Home screen.
 */
import { useMemo } from 'react';
import dayjs from 'dayjs';
import type { Suggestion } from '@/api/homeApi';
import type { HomeDeskModel } from '@/items/pictures/homeDesk';
import type { SectionScene } from '@/items/pictures/emptyScenes';
import { dedicatedViewOf, isAlbumMedia } from '@/items/registry';
import { streakOf } from '@/items/streak';
import { getTodayISO } from '@/lib/dateUtils';
import { selectSnapshot, useItemsStore } from '@/stores/itemsStore';
import { tasksLists } from '@/stores/selectors/lists';
import { computeSyncDisplayState, useSyncStore } from '@/stores/syncStore';
import { useTaskList } from '@/stores/tasksStore';
import { useJournalDays } from './journalDays';

interface DeskTask {
  completed: boolean;
  completedAt?: string;
  dueDate?: string | null;
  list: string;
}

interface DeskInput {
  tasks: readonly DeskTask[];
  /** The task lists that are live (not deleted or hidden). */
  lists: ReadonlySet<string>;
  today: string;
  journalDays: ReadonlySet<string>;
  suggestions: readonly Suggestion[] | null;
  news: boolean;
  sync: HomeDeskModel['sync'];
}

/** The section an item belongs to, for the laptop's screen: photos and videos are Photos, other files the Drive. */
function workOf(suggestions: readonly Suggestion[] | null): SectionScene | null {
  const item = suggestions?.[0]?.item;
  if (!item) return null;
  return isAlbumMedia({ type: item.type, mime: item.mime ?? '' }) ? 'photos' : dedicatedViewOf(item.type);
}

export function homeDeskModel({ tasks, lists, today, journalDays, suggestions, news, sync }: DeskInput): HomeDeskModel {
  let due = 0;
  let overdue = 0;
  let done = 0;
  for (const task of tasks) {
    if (!lists.has(task.list)) continue;
    if (task.completed) {
      if (task.completedAt && dayjs(task.completedAt).format('YYYY-MM-DD') === today) done++;
      continue;
    }
    const day = (task.dueDate ?? '').slice(0, 10);
    if (day === today) due++;
    else if (day !== '' && day < today) overdue++;
  }
  return { due, overdue, done, journal: journalDays.has(today), streak: streakOf(journalDays, today), work: workOf(suggestions), news, sync };
}

/** The desk's model for Home, kept stable while nothing it shows changes. */
export function useHomeDesk(suggestions: readonly Suggestion[] | null, news: boolean): HomeDeskModel {
  const tasks = useTaskList();
  const snapshot = useItemsStore(selectSnapshot);
  const journalDays = useJournalDays();
  const isOnline = useSyncStore((s) => s.isOnline);
  const errors = useSyncStore((s) => s.errors);
  const isSyncing = useSyncStore((s) => s.isSyncing);
  const pendingCount = useSyncStore((s) => s.pendingCount);
  const sync = computeSyncDisplayState({ isOnline, errors, isSyncing, pendingCount });
  const today = getTodayISO();
  const { due, overdue, done, journal, streak, work } = useMemo(() => {
    const lists = new Set(tasksLists(snapshot).flatMap((group) => group.lists.map((list) => list.id)));
    return homeDeskModel({ tasks, lists, today, journalDays, suggestions, news, sync });
  }, [tasks, snapshot, today, journalDays, suggestions, news, sync]);
  // A new object only when something the desk shows changed, so a card does not fly for nothing.
  return useMemo(() => ({ due, overdue, done, journal, streak, work, news, sync }), [due, overdue, done, journal, streak, work, news, sync]);
}
