/**
 * @file listActivity.ts
 * @description Reads a list's activity feed for the quiet "Sam completed 3 today" line: who else completed tasks today, and the sentence for it. Pure, so the rules are tested.
 * Used by: ListActivityLine.
 */
import dayjs from 'dayjs';
import type { ActivityEntry } from '@/api/homeApi';

export interface DoneBy {
  /** The person's user id, for opening the activity filtered to them. */
  id: string;
  name: string;
  count: number;
}

/** The people other than `me` who completed tasks today, most first. A merged row counts its steps. */
export function doneTodayBy(entries: readonly ActivityEntry[], me: string | undefined, now = dayjs()): DoneBy[] {
  const counts = new Map<string, DoneBy>();
  for (const entry of entries) {
    if (entry.actor === me || !dayjs(entry.created).isSame(now, 'day')) continue;
    const done = entry.action === 'task_completed' ? 1 : (entry.data?.steps ?? []).includes('task_completed') ? 1 : 0;
    if (done === 0) continue;
    const found = counts.get(entry.actor) ?? { id: entry.actor, name: entry.actorName || 'Someone', count: 0 };
    found.count += done;
    counts.set(entry.actor, found);
  }
  return [...counts.values()].sort((a, b) => b.count - a.count);
}

/** "Sam completed 3 today", "Sam completed 3 and Eva 1 today"; empty when nobody did. */
export function doneTodayText(done: readonly DoneBy[]): string {
  const [first, second, ...rest] = done;
  if (!first) return '';
  const others = [second, ...rest].filter((d): d is DoneBy => d !== undefined);
  const tail = others.length === 0 ? '' : ` and ${others.map((d) => `${d.name} ${d.count}`).join(', ')}`;
  return `${first.name} completed ${first.count}${tail} today`;
}
