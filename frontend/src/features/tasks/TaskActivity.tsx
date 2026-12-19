/**
 * @file TaskActivity.tsx
 * @description The last section of the task panel: what people did to this task (added, completed, moved, scheduled, assigned, its priority changed), newest first, each with who and when. The log belongs to the task's list, and the server narrows the list's feed to this task (`?task=`), so a busy list costs nothing extra; "Show older" pages through the task's own rows. No comments.
 *
 * Tasks sync to the server a moment after an edit, and that is when the row exists: the feed is read again when one of the task's writes reaches the server (the engine's `op-synced`), and a change from elsewhere reloads it after a short delay.
 * Used by: TaskDetailPane.
 */
import { useEffect, useState } from 'react';
import { fetchItemActivity, type ActivityEntry } from '@/api/homeApi';
import { describeActivity } from '@/items/activityText';
import { PersonAvatar } from '@/items/ui/PersonAvatar';
import { relativeTime } from '@/lib/format';
import { useAuthStore } from '@/stores/authStore';
import { syncEngine } from '@/sync/engine';

interface TaskActivityProps {
  taskId: string;
  list: string;
  /** Changes whenever the task does, to reload the feed. */
  version: string;
}

interface Loaded {
  key: string;
  entries: ActivityEntry[];
  next: string | null;
  failed: boolean;
}

export function TaskActivity({ taskId, list, version }: TaskActivityProps) {
  const me = useAuthStore((s) => s.user?.id);
  const [settled, setSettled] = useState(version);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [more, setMore] = useState(false);
  const key = `${list}:${taskId}`;

  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(version), 2500);
    return () => window.clearTimeout(timer);
  }, [version]);

  // This person's own edits do not change `version` (the server's echo of a write is skipped), so the feed is read again as each
  // of the task's writes reaches the server: the row follows High, Medium, Low as they are picked.
  const [pushed, setPushed] = useState(0);
  useEffect(() => {
    let timer = 0;
    const stop = syncEngine.subscribe((event) => {
      if (event.type !== 'op-synced' || (event.data as { recordId?: string } | undefined)?.recordId !== taskId) return;
      window.clearTimeout(timer);
      // Writes come in bursts (a tick and its time); one read after the last.
      timer = window.setTimeout(() => setPushed((n) => n + 1), 120);
    });
    return () => {
      window.clearTimeout(timer);
      stop();
    };
  }, [taskId]);

  useEffect(() => {
    let current = true;
    const load = async () => {
      try {
        const page = await fetchItemActivity(list, undefined, taskId);
        if (current) setLoaded({ key, entries: page.items, next: page.nextCursor, failed: false });
      } catch {
        if (current) setLoaded({ key, entries: [], next: null, failed: true });
      }
    };
    void load();
    return () => {
      current = false;
    };
  }, [key, list, taskId, settled, pushed]);

  const shown = loaded?.key === key ? loaded : null;
  const loadMore = async () => {
    if (!shown?.next) return;
    setMore(true);
    try {
      const page = await fetchItemActivity(list, shown.next, taskId);
      setLoaded({ key, entries: [...shown.entries, ...page.items], next: page.nextCursor, failed: false });
    } catch {
      setLoaded({ ...shown, failed: true });
    } finally {
      setMore(false);
    }
  };

  return (
    <section aria-label="Activity" data-testid="task-activity" className="flex flex-col gap-2.5 border-t border-[var(--line)] pt-3.5">
      <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">Activity</h3>
      {shown === null ? (
        <p role="status" aria-busy="true" className="text-sm text-[var(--ink-2)]">
          Loading…
        </p>
      ) : shown.failed && shown.entries.length === 0 ? (
        <p role="alert" className="text-sm text-[var(--ink-2)]">
          Could not load the activity.
        </p>
      ) : shown.entries.length === 0 ? (
        <p className="text-sm text-[var(--ink-2)]">{shown.next ? 'Nothing in the latest changes of the list.' : 'Nothing has happened to this task yet.'}</p>
      ) : (
        <ul aria-label="Task activity" className="flex flex-col gap-3">
          {shown.entries.map((entry) => (
            <li key={entry.id} className="flex gap-2.5 text-[13px] leading-[18px]">
              <PersonAvatar userId={entry.actor} name={entry.actorName} />
              <div className="min-w-0">
                <p className="text-[var(--ink)]">
                  <b className="font-medium">{entry.actor === me ? 'You' : entry.actorName || 'Someone'}</b> {describeActivity(entry)}
                </p>
                <p className="text-xs text-[var(--ink-2)]">{relativeTime(entry.created)}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
      {shown?.next ? (
        <button
          type="button"
          onClick={() => void loadMore()}
          disabled={more}
          className="h-9 self-start rounded-full border border-[var(--line-2)] px-4 text-sm text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none disabled:opacity-50"
        >
          Show older
        </button>
      ) : null}
    </section>
  );
}
