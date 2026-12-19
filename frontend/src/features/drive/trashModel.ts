/**
 * @file trashModel.ts
 * @description What the Trash says about time: when a trashed item is deleted for good (30 days after it was deleted, the server's retention), how that reads ("Gone in 2 days", "18 days left"), how far through its 30 days it is (the bar, coral only past 80%), the order by what expires soonest, and the "Leaving this week" split. Pure, so it is tested without a browser.
 *
 * Used by: TrashView.
 */

/** The server keeps a trash root for this long (`TrashRetention` in backend/internal/items/trash.go). */
export const TRASH_RETENTION_DAYS = 30;
/** Items with this many days or fewer left are "leaving this week". */
export const LEAVING_SOON_DAYS = 7;
/** The bar turns coral past this share of the 30 days. */
export const HOT_SHARE = 0.8;

const DAY = 24 * 60 * 60 * 1000;

/** The server's `2026-10-11 08:00:00.000Z` as a time; NaN when it is not one. */
export function deletedTime(deleted: string): number {
  return Date.parse(deleted.replace(' ', 'T'));
}

/** Whole days until the item is deleted for good, rounded up (0 when it goes today); null when the delete time is unknown. */
export function daysLeft(deleted: string, now: number): number | null {
  const time = deletedTime(deleted);
  if (!Number.isFinite(time)) return null;
  return Math.max(0, Math.ceil((time + TRASH_RETENTION_DAYS * DAY - now) / DAY));
}

/** "Gone today", "Gone tomorrow", "Gone in 2 days" within the week, then "18 days left". */
export function expiryText(left: number | null): string {
  if (left === null) return '';
  if (left <= 0) return 'Gone today';
  if (left === 1) return 'Gone tomorrow';
  if (left <= LEAVING_SOON_DAYS) return `Gone in ${left} days`;
  return `${left} days left`;
}

/** How much of the 30 days has passed, from 0 to 1 (the bar's fill). */
export function elapsedShare(deleted: string, now: number): number {
  const time = deletedTime(deleted);
  if (!Number.isFinite(time)) return 0;
  return Math.min(1, Math.max(0, (now - time) / (TRASH_RETENTION_DAYS * DAY)));
}

export interface Expiring {
  deleted: string;
}

/** The entries that expire soonest first (deleted longest ago); entries with an unknown time go last. */
export function sortByExpiry<T extends Expiring>(entries: readonly T[]): T[] {
  return entries
    .map((entry, index) => ({ entry, index, time: deletedTime(entry.deleted) }))
    .sort((a, b) => {
      const aKnown = Number.isFinite(a.time);
      const bKnown = Number.isFinite(b.time);
      if (aKnown !== bKnown) return aKnown ? -1 : 1;
      return a.time - b.time || a.index - b.index;
    })
    .map(({ entry }) => entry);
}

export interface TrashSection<T> {
  id: 'soon' | 'later';
  label: string;
  entries: T[];
}

/** The sorted entries in "Leaving this week" and "Later"; an empty section is left out. */
export function trashSections<T extends Expiring>(entries: readonly T[], now: number): Array<TrashSection<T>> {
  const sorted = sortByExpiry(entries);
  const soon = sorted.filter((entry) => (daysLeft(entry.deleted, now) ?? Infinity) <= LEAVING_SOON_DAYS);
  const later = sorted.filter((entry) => !soon.includes(entry));
  return [
    { id: 'soon' as const, label: 'Leaving this week', entries: soon },
    { id: 'later' as const, label: 'Later', entries: later },
  ].filter((section) => section.entries.length > 0);
}
