/**
 * @file paletteEmpty.ts
 * @description What the palette lists before anything is typed (pure): recent searches, suggested filters, the smart folders ("Saved as smart folders", with their counts) and the items changed last. They are entries like any other, so the arrows and Enter work on them.
 *
 * Used by: the command palette.
 */
import type { ItemsSnapshot } from '@/stores/selectors/tree';
import type { PaletteFilters } from './queryFilters';
import { localItemEntries, smartFolderEntries, type PaletteEntry } from './paletteEntries';
import { recentLabel, type RecentSearch } from './recentSearches';

export interface SuggestedFilter {
  label: string;
  filters: PaletteFilters;
}

/** The filters offered under "Try a filter"; "Edited by me" joins when the signed-in user is known. There is no "Shared with me": Drift shares by public link, so no item is shared with a particular person. */
export function suggestedFilters(me: string): SuggestedFilter[] {
  return [
    { label: 'PDFs', filters: { kinds: ['pdf'] } },
    { label: 'Images', filters: { kinds: ['image'] } },
    { label: 'Videos', filters: { kinds: ['video'] } },
    { label: 'Spreadsheets', filters: { kinds: ['sheet'] } },
    { label: 'Modified today', filters: { modified: 'today' } },
    { label: 'Modified this week', filters: { modified: 'week' } },
    { label: 'Due soon', filters: { due: 'soon' } },
    ...(me ? [{ label: 'Edited by me', filters: { people: [me] } }] : []),
  ];
}

const SMART_SHOWN = 4;
const ITEMS_SHOWN = 4;

export function emptyEntries(input: {
  snapshot: ItemsSnapshot;
  recents: readonly RecentSearch[];
  smartCounts: Parameters<typeof smartFolderEntries>[2];
  nameOf: (id: string) => string;
  me: string;
  now?: number;
}): PaletteEntry[] {
  const { snapshot, recents, smartCounts, nameOf, me, now } = input;
  const all = localItemEntries(snapshot, '', 40, {}, now);
  const smart = smartFolderEntries(
    all.filter((entry) => entry.type === 'smart'),
    snapshot,
    smartCounts,
  ).slice(0, SMART_SHOWN);
  return [
    ...recents.map(
      (recent, index): PaletteEntry => ({
        id: `recent-search-${index}`,
        group: 'Recent searches',
        scope: 'files',
        title: recentLabel(recent, nameOf),
        subtitle: `${recent.n} ${recent.n === 1 ? 'result' : 'results'}`,
        action: { kind: 'search', q: recent.q, filters: recent.filters },
      }),
    ),
    ...suggestedFilters(me).map(
      (filter): PaletteEntry => ({ id: `filter-${filter.label}`, group: 'Try a filter', scope: 'files', title: filter.label, action: { kind: 'applyFilter', filters: filter.filters } }),
    ),
    ...smart.map((entry): PaletteEntry => ({ ...entry, group: 'Saved as smart folders' })),
    ...all.filter((entry) => entry.type !== 'smart').slice(0, ITEMS_SHOWN),
  ];
}
