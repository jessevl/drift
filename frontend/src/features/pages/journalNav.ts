/**
 * @file journalNav.ts
 * @description Which journal entries lie before and after an open one: the nearest earlier and later day that has an entry in the Journal folder (days without one are skipped, so the arrows never make empty pages).
 * Used by: JournalNav.
 */
import type { Item } from '@/items/types';

const ENTRY = /^(\d{4}-\d{2}-\d{2})\.dpages?$/;

/** The day an item's name stands for when it is a journal entry (a page named for a date in the Journal folder), else null. */
export function journalDayOf(item: Pick<Item, 'name' | 'parent' | 'deleted'>, journalId: string | undefined): string | null {
  if (!journalId || item.parent !== journalId || item.deleted) return null;
  return ENTRY.exec(item.name)?.[1] ?? null;
}

export interface JournalNeighbours {
  day: string;
  previous: Item | null;
  next: Item | null;
}

/** The entry's day and the entries on either side of it, or null when the item is not a journal entry. */
export function journalNeighbours(item: Item, items: Readonly<Record<string, Item>>): JournalNeighbours | null {
  const journal = Object.values(items).find((candidate) => candidate.system === 'journal' && !candidate.deleted);
  const day = journalDayOf(item, journal?.id);
  if (!day || !journal) return null;
  let previous: { day: string; item: Item } | null = null;
  let next: { day: string; item: Item } | null = null;
  for (const candidate of Object.values(items)) {
    const other = journalDayOf(candidate, journal.id);
    if (!other || other === day) continue;
    if (other < day && (!previous || other > previous.day)) previous = { day: other, item: candidate };
    if (other > day && (!next || other < next.day)) next = { day: other, item: candidate };
  }
  return { day, previous: previous?.item ?? null, next: next?.item ?? null };
}
