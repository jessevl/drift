/**
 * @file ActivityPanel.tsx
 * @description The side panel's Activity feed (a tab in some contexts, the last section of the Info panel in the drive, where it shows the latest few and a Show more): what people did to the item (created, renamed, moved, deleted, restored), newest first, with bursts combined ("added 12 photos"). Loads more on request.
 *
 * Used by: InfoPanel.
 */
import { useEffect, useState } from 'react';
import { fetchItemActivity, type ActivityEntry } from '@/api/homeApi';
import { describeActivity } from '@/items/activityText';
import { PersonAvatar } from '@/items/ui/PersonAvatar';
import { relativeTime } from '@/lib/format';
import { versionClock } from '@/items/versions/versionFormat';
import { getTypeDef } from '@/items/registry';
import { useAuthStore } from '@/stores/authStore';
import { usePageVersionStore } from '@/stores/pageVersionStore';
import { useTasksStore } from '@/stores/tasksStore';
import { useSubjectItem } from './useSubjectItem';

interface Loaded {
  id: string;
  entries: ActivityEntry[];
  next: string | null;
  failed: boolean;
}

interface ActivityPanelProps {
  /** Inside the Info panel's scroll: no heading or padding of its own, and only the latest `limit` entries until Show more. */
  embedded?: boolean;
  limit?: number;
  /** Opens the Versions section of the same panel ("Show in Versions"). */
  onShowVersion?: (time: string) => void;
  /** Only this person's lines, with a "Sam · Everyone" switch to leave the filter. */
  person?: { id: string; name: string } | null;
  onPerson?: (person: { id: string; name: string } | null) => void;
}

export function ActivityPanel({ embedded = false, limit = 4, onShowVersion, person = null, onPerson }: ActivityPanelProps = {}) {
  const item = useSubjectItem();
  const me = useAuthStore((s) => s.user?.id);
  const id = item?.id ?? '';
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [more, setMore] = useState(false);
  const [expanded, setExpanded] = useState(false);
  // Tasks sync to the server a moment after an edit, and that is when their activity row exists: a change in this list's
  // tasks reloads the feed after a short delay. Items that are not task lists have no tasks, so the stamp stays ''.
  const taskStamp = useTasksStore((s) => {
    let stamp = '';
    for (const task of Object.values(s.tasksById)) {
      const updated = task.updated ?? '';
      if (task.list === id && updated > stamp) stamp = updated;
    }
    return stamp;
  });
  const [settled, setSettled] = useState(taskStamp);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(taskStamp), 2500);
    return () => window.clearTimeout(timer);
  }, [taskStamp]);

  useEffect(() => {
    if (id === '') return;
    let current = true;
    fetchItemActivity(id)
      .then((page) => current && setLoaded({ id, entries: page.items, next: page.nextCursor, failed: false }))
      .catch(() => current && setLoaded({ id, entries: [], next: null, failed: true }));
    return () => {
      current = false;
    };
    // Reload when the item changes elsewhere: a rename or a move is an event of this very list.
  }, [id, item?.updated, item?.parent, item?.name, settled]);

  if (!item) return <p className="p-[18px] text-sm text-[var(--ink-2)]">Select an item to see its activity.</p>;
  const loadedHere = loaded?.id === id ? loaded : null;
  const shown = loadedHere && person ? { ...loadedHere, entries: loadedHere.entries.filter((entry) => entry.actor === person.id) } : loadedHere;

  const loadMore = async () => {
    if (!shown?.next) return;
    setMore(true);
    try {
      const page = await fetchItemActivity(id, shown.next);
      setLoaded({ id, entries: [...shown.entries, ...page.items], next: page.nextCursor, failed: false });
    } catch {
      setLoaded({ ...shown, failed: true });
    } finally {
      setMore(false);
    }
  };

  return (
    <div className={embedded ? 'flex flex-col gap-3' : 'flex flex-col gap-3 px-[18px] pb-[18px] pt-[18px]'}>
      {person && onPerson ? (
        <div role="group" aria-label="Whose activity" className="flex w-fit items-center gap-0.5 rounded-full border border-[var(--line-2)] p-0.5">
          <button type="button" aria-pressed="true" className="h-8 rounded-full bg-[var(--paper-3)] px-3.5 text-[13px] font-semibold text-[var(--ink)]">
            {person.name}
          </button>
          <button type="button" aria-pressed="false" onClick={() => onPerson(null)} className="h-8 rounded-full px-3.5 text-[13px] font-medium text-[var(--ink-2)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
            Everyone
          </button>
        </div>
      ) : null}
      {embedded ? null : <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">Activity</h3>}
      {shown === null ? (
        <p role="status" aria-busy="true" className="text-sm text-[var(--ink-2)]">
          Loading…
        </p>
      ) : shown.failed && shown.entries.length === 0 ? (
        <p role="alert" className="text-sm text-[var(--ink-2)]">
          Could not load the activity.
        </p>
      ) : shown.entries.length === 0 ? (
        <p data-testid="activity-empty" className="text-sm text-[var(--ink-2)]">
          Nothing has happened to this item yet.
        </p>
      ) : (
        <ul aria-label="Activity" className="flex flex-col gap-3.5">
          {(embedded && !expanded ? shown.entries.slice(0, limit) : shown.entries).map((entry) => (
            <li key={entry.id} className="flex gap-2.5 text-[13px] leading-[18px]">
              <PersonAvatar userId={entry.actor} name={entry.actorName} />
              <div className="min-w-0">
                <p className="text-[var(--ink)]">
                  <b className="font-medium">{entry.actor === me ? 'You' : entry.actorName || 'Someone'}</b> {describeActivity(entry)}
                </p>
                <p className="text-xs text-[var(--ink-2)]">
                  {relativeTime(entry.created)}
                  {entry.action === 'edited' && entry.data?.last ? ` · ${versionClock(entry.created)} to ${versionClock(entry.data.last)}` : ''}
                </p>
                {entry.action === 'edited' && getTypeDef(item.type).versioned ? (
                  <button
                    type="button"
                    onClick={() => {
                      const time = entry.data?.last ?? entry.created;
                      onShowVersion?.(time);
                      usePageVersionStore.getState().focusTime(item.id, time);
                    }}
                    className="mt-0.5 rounded-full text-xs font-medium text-[var(--coral-ink)] underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
                  >
                    Show in Versions
                  </button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {embedded && !expanded && shown !== null && shown.entries.length > limit ? (
        <button type="button" onClick={() => setExpanded(true)} className="h-9 self-start rounded-full border border-[var(--line-2)] px-4 text-sm text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
          Show more
        </button>
      ) : null}
      {shown?.next && (!embedded || expanded) ? (
        <button
          type="button"
          onClick={() => void loadMore()}
          disabled={more}
          className="h-9 self-start rounded-full border border-[var(--line-2)] px-4 text-sm text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none disabled:opacity-50"
        >
          Show older
        </button>
      ) : null}
    </div>
  );
}
