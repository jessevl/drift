/**
 * @file recency.ts
 * @description Groups items by how recently they changed for the Visual mode: Today, Yesterday, This week (two to six days ago), This month, Last month, Earlier this year, then one group per year. Days are the viewer's local days. Pure, so it is tested without a browser.
 *
 * Items keep their order inside a group; groups come newest first. An item without a usable date lands in "Earlier".
 * Used by: the Visual mode of the children view.
 */
import type { Item } from '@/items/types';

export interface RecencyGroup {
  /** Stable key: `today`, `yesterday`, `week`, `month`, `last-month`, `year`, `y2024`, `earlier`. */
  id: string;
  label: string;
  items: Item[];
}

interface Bucket {
  id: string;
  label: string;
  /** Newer buckets have a lower rank; years rank by distance. */
  rank: number;
}

const DAY = 24 * 60 * 60 * 1000;

const startOfDay = (time: number): number => {
  const date = new Date(time);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
};

/** The bucket a change time belongs to, relative to now. */
export function recencyBucket(updated: string, now: number): Bucket {
  const time = Date.parse(updated);
  if (!Number.isFinite(time)) return { id: 'earlier', label: 'Earlier', rank: Number.MAX_SAFE_INTEGER };
  const today = startOfDay(now);
  const days = Math.round((today - startOfDay(time)) / DAY);
  if (days <= 0) return { id: 'today', label: 'Today', rank: 0 };
  if (days === 1) return { id: 'yesterday', label: 'Yesterday', rank: 1 };
  if (days < 7) return { id: 'week', label: 'This week', rank: 2 };
  const then = new Date(time);
  const current = new Date(now);
  const monthsBack = (current.getFullYear() - then.getFullYear()) * 12 + current.getMonth() - then.getMonth();
  if (monthsBack === 0) return { id: 'month', label: 'This month', rank: 3 };
  if (monthsBack === 1) return { id: 'last-month', label: 'Last month', rank: 4 };
  if (then.getFullYear() === current.getFullYear()) return { id: 'year', label: 'Earlier this year', rank: 5 };
  return { id: `y${then.getFullYear()}`, label: String(then.getFullYear()), rank: 6 + (current.getFullYear() - then.getFullYear()) };
}

/** The items in recency groups, newest group first. */
export function groupByRecency(items: readonly Item[], now: number): RecencyGroup[] {
  const groups = new Map<string, RecencyGroup & { rank: number }>();
  for (const item of items) {
    const bucket = recencyBucket(item.updated, now);
    const group = groups.get(bucket.id) ?? { id: bucket.id, label: bucket.label, rank: bucket.rank, items: [] };
    group.items.push(item);
    groups.set(bucket.id, group);
  }
  return [...groups.values()].sort((a, b) => a.rank - b.rank).map(({ id, label, items: grouped }) => ({ id, label, items: grouped }));
}
