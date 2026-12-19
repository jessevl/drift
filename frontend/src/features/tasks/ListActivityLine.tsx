/**
 * @file ListActivityLine.tsx
 * @description A quiet line under a list's title: "Sam completed 3 today", from the list's activity feed. It is a chip that opens the side panel on the list's activity, filtered to that person (on a phone the panel is a sheet); 44 px to a finger. Its height is held when nobody else did anything today.
 * Used by: the task list view.
 */
import { useEffect, useRef, useState } from 'react';
import { fetchItemActivity, type ActivityEntry } from '@/api/homeApi';
import { useAuthStore } from '@/stores/authStore';
import { changedByOthers, listSeenAt, markListSeen, useTaskChangesStore } from '@/stores/taskChangesStore';
import { useTaskUiStore } from '@/stores/taskUiStore';
import { Check, ChevronRight } from '@/items/icons/lucide';
import { doneTodayBy, doneTodayText } from './listActivity';

/** `version` changes whenever the list's tasks do; the feed is read again at once (and a moment later), so the line follows a change as it arrives. */
export function ListActivityLine({ listId, version }: { listId: string; version: string }) {
  const me = useAuthStore((s) => s.user?.id);
  const [entries, setEntries] = useState<ActivityEntry[]>([]);

  // When the list was last open, read once on entering it: "changed by Sam" marks what happened since, and leaving the list counts as having seen it.
  const since = useRef('');
  useEffect(() => {
    since.current = listSeenAt(listId);
    return () => {
      markListSeen(listId);
      useTaskChangesStore.getState().clear();
    };
  }, [listId]);

  useEffect(() => {
    let current = true;
    const read = () =>
      fetchItemActivity(listId)
        .then((page) => {
          if (!current) return;
          setEntries(page.items);
          useTaskChangesStore.getState().set(changedByOthers(page.items, me, since.current));
        })
        .catch(() => undefined);
    // At once, so a tick from Sam shows in the line as its row leaves; and once more a moment later, for the rare change whose
    // feed row the server writes just after it sends the task (the task goes out when it is saved, its activity right after).
    void read();
    const again = window.setTimeout(() => void read(), 700);
    return () => {
      current = false;
      window.clearTimeout(again);
    };
  }, [listId, version, me]);

  const done = doneTodayBy(entries, me);
  const text = doneTodayText(done);
  const first = done[0];
  // The line's height is held while the feed loads and when there is nothing to say, so it appearing moves nothing.
  if (!text) return <div aria-hidden="true" className="-mt-1 h-7" />;
  // A chip that reads as a control (a tick, who and how many, a chevron), 28 px to the eye; on a touch screen its hit area is 44 px, pulled into the
  // same line so the list does not move (an 18 px line of quiet text was not obviously tappable).
  return (
    <button
      type="button"
      data-testid="list-activity-line"
      onClick={() => useTaskUiStore.getState().showActivity(first ? { id: first.id, name: first.name } : undefined)}
      className="group/line -mt-1 flex h-7 w-fit max-w-full items-center rounded-full text-left outline-none [@media(pointer:coarse)]:-mb-2 [@media(pointer:coarse)]:-mt-3 [@media(pointer:coarse)]:h-11"
    >
      <span className="flex h-7 min-w-0 items-center gap-1.5 rounded-full bg-[var(--paper-2)] pl-1 pr-2 text-[12.5px] text-[var(--ink-2)] shadow-[inset_0_0_0_1px_var(--line)] group-hover/line:bg-[var(--hover)] group-hover/line:text-[var(--ink)] group-focus-visible/line:ring-2 group-focus-visible/line:ring-[var(--focus-ring)]">
        <span className="flex h-5 w-5 flex-none items-center justify-center rounded-full bg-[var(--paper)] shadow-[inset_0_0_0_1px_var(--line)]">
          <Check className="h-3 w-3" strokeWidth={2.2} aria-hidden="true" />
        </span>
        <span className="truncate">{text}</span>
        <ChevronRight className="h-3.5 w-3.5 flex-none" strokeWidth={1.8} aria-hidden="true" />
      </span>
    </button>
  );
}
