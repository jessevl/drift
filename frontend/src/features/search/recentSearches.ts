/**
 * @file recentSearches.ts
 * @description The palette's recent searches, kept on this device: the text and chips of a search that led somewhere, with how many results it had. Newest first, no repeats, six at most. Storage can be blocked, so reading falls back to none and writing is best effort.
 *
 * Used by: the command palette, its empty state.
 */
import { filterChips, type PaletteFilters } from './queryFilters';

export interface RecentSearch {
  q: string;
  filters: PaletteFilters;
  /** Results the search had when it was used. */
  n: number;
}

const KEY = 'drift-recent-searches';
export const RECENT_LIMIT = 6;

function sameSearch(a: RecentSearch, b: RecentSearch): boolean {
  return a.q.trim().toLowerCase() === b.q.trim().toLowerCase() && JSON.stringify(a.filters) === JSON.stringify(b.filters);
}

/** The list with `entry` first, an earlier copy of it dropped, cut to the limit. A search with neither text nor chips is not kept. */
export function addRecent(recents: readonly RecentSearch[], entry: RecentSearch): RecentSearch[] {
  if (entry.q.trim() === '' && filterChips(entry.filters, () => '').length === 0) return [...recents];
  return [entry, ...recents.filter((r) => !sameSearch(r, entry))].slice(0, RECENT_LIMIT);
}

/** "pdf from Mila · floor": the chips' words, then the text. */
export function recentLabel(recent: RecentSearch, nameOf: (id: string) => string): string {
  const chips = filterChips(recent.filters, nameOf).map((chip) => chip.label);
  return [...chips, recent.q.trim()].filter(Boolean).join(' · ');
}

export function readRecents(): RecentSearch[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .flatMap((raw): RecentSearch[] => {
        if (typeof raw !== 'object' || raw === null) return [];
        const { q, filters, n } = raw as Record<string, unknown>;
        return typeof q === 'string' && typeof n === 'number' ? [{ q, n, filters: typeof filters === 'object' && filters !== null ? (filters as PaletteFilters) : {} }] : [];
      })
      .slice(0, RECENT_LIMIT);
  } catch {
    return [];
  }
}

/** Remembers a search; returns the new list. */
export function rememberSearch(entry: RecentSearch): RecentSearch[] {
  const next = addRecent(readRecents(), entry);
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Blocked storage only means the search is not remembered.
  }
  return next;
}
