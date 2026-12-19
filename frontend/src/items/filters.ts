/**
 * @file filters.ts
 * @description Pure functions of a container's listing: apply the filters, count the tab pills, collect tags and people, and group by tag for the board.
 * Based on planneer@a73f6b2:frontend/src/components/layout/SortFilterViewBar.tsx (the filter logic)
 *
 * They work on the rows loaded so far. A folder with more rows than a page asks the server for the same filters
 * (`serverFilters`), whose counts (`/counts`) replace `tabCounts` on the tab pills.
 * Used by: ChildrenView, the container toolbar.
 */
import type { ListingFilters } from '@/api/listingApi';
import { parseTime } from '@/lib/format';
import { glyphKindOf, type GlyphKind } from './glyphKinds';
import { isPageFolder } from './pageFolders';
import type { ItemFilters, ModifiedRange } from './viewSettings';
import type { Item, ItemType } from './types';

const DAY = 24 * 60 * 60 * 1000;

/** How far back each modified range reaches, in milliseconds. */
const RANGE_MS: Record<Exclude<ModifiedRange, 'any'>, number> = { today: DAY, week: 7 * DAY, month: 30 * DAY, year: 365 * DAY };

/**
 * The type an item is listed as. A page folder is one page in a listing (the drive shows `Budget.dpages`), so the tab pills,
 * their counts and the type chip treat it as a page, exactly as the server's filters do.
 */
export function listedType(item: Pick<Item, 'type' | 'index'>): ItemType {
  return isPageFolder(item) ? 'page' : item.type;
}

/** The glyph kind of an item (for the type chip). */
export function kindOf(item: Item): GlyphKind {
  return isPageFolder(item) ? 'page' : glyphKindOf(item);
}

/** Whether an item passes the filters. `now` is a parameter so tests can fix the clock. */
export function matchesFilters(item: Item, filters: ItemFilters, now: number): boolean {
  if (filters.tab && filters.tab !== 'all' && listedType(item) !== filters.tab) return false;
  if (filters.kinds?.length && !filters.kinds.includes(kindOf(item))) return false;
  if (filters.modified && filters.modified !== 'any') {
    const modified = parseTime(item.updated);
    if (Number.isNaN(modified) || now - modified > RANGE_MS[filters.modified]) return false;
  }
  if (filters.people?.length && !filters.people.includes(item.updatedBy)) return false;
  if (filters.tags?.length) {
    const own = item.tags ?? [];
    if (!filters.tags.some((tag) => own.includes(tag))) return false;
  }
  return true;
}

/** The items that pass the filters, in their order. */
export function applyFilters(items: readonly Item[], filters: ItemFilters, now: number = Date.now()): Item[] {
  const active = Boolean(
    (filters.tab && filters.tab !== 'all') || filters.kinds?.length || (filters.modified && filters.modified !== 'any') || filters.people?.length || filters.tags?.length,
  );
  return active ? items.filter((item) => matchesFilters(item, filters, now)) : [...items];
}

/** How many items each tab pill would show: the tab itself is not applied, the other filters are. */
export function tabCounts(items: readonly Item[], filters: ItemFilters, now: number = Date.now()): Record<ItemType | 'all', number> {
  const counts: Record<string, number> = { all: 0 };
  for (const item of items) {
    if (!matchesFilters(item, { ...filters, tab: 'all' }, now)) continue;
    counts.all = (counts.all ?? 0) + 1;
    const type = listedType(item);
    counts[type] = (counts[type] ?? 0) + 1;
  }
  return counts as Record<ItemType | 'all', number>;
}

/** The tags used by the items, most used first, then by name. */
export function collectTags(items: readonly Item[]): string[] {
  const uses = new Map<string, number>();
  for (const item of items) for (const tag of item.tags ?? []) uses.set(tag, (uses.get(tag) ?? 0) + 1);
  return [...uses.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([tag]) => tag);
}

/** The glyph kinds present among the items, in a stable order. */
export function collectKinds(items: readonly Item[]): GlyphKind[] {
  return [...new Set(items.map(kindOf))].sort();
}

/** The people who last changed an item, most items first. */
export function collectPeople(items: readonly Item[]): string[] {
  const uses = new Map<string, number>();
  for (const item of items) if (item.updatedBy) uses.set(item.updatedBy, (uses.get(item.updatedBy) ?? 0) + 1);
  return [...uses.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([id]) => id);
}

/** The filters as the listing endpoint takes them: the tab is the type, the people are the `by` ids. */
export function serverFilters(filters: ItemFilters): ListingFilters {
  const out: ListingFilters = {};
  if (filters.tab && filters.tab !== 'all') out.types = [filters.tab];
  if (filters.kinds?.length) out.kinds = [...filters.kinds];
  if (filters.modified && filters.modified !== 'any') out.modified = filters.modified;
  if (filters.people?.length) out.by = [...filters.people];
  if (filters.tags?.length) out.tags = [...filters.tags];
  return out;
}
