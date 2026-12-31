/**
 * @file filterLabels.ts
 * @description The words for a listing's filters: the name of a type and of a time range, and the names of the filters that are on.
 * Used by: the filter pills and chips (ContainerToolbar) and the phone's View button (PhoneListHead).
 */
import type { ItemType } from '@/generated/itemTypes';
import { kindLabel } from '@/items/glyphKinds';
import type { ItemFilters, ModifiedRange } from '@/items/viewSettings';

export const TAB_LABELS: Record<ItemType, string> = { folder: 'Folders', page: 'Pages', tasks: 'Task lists', whiteboard: 'Whiteboards', base: 'Bases', smart: 'Smart folders', album: 'Albums', file: 'Files' };
export const MODIFIED_LABELS: Record<ModifiedRange, string> = { any: 'Any time', today: 'Today', week: 'Past 7 days', month: 'Past 30 days', year: 'Past year' };

/** What the filters that are on say, one entry per filter; `names` are the people's. */
export function filterNames(filters: ItemFilters, names: Readonly<Record<string, string>>): string[] {
  return [
    ...(filters.tab && filters.tab !== 'all' ? [TAB_LABELS[filters.tab]] : []),
    ...(filters.kinds?.length ? [filters.kinds.map(kindLabel).join(', ')] : []),
    ...(filters.modified && filters.modified !== 'any' ? [MODIFIED_LABELS[filters.modified]] : []),
    ...(filters.people?.length ? [filters.people.map((id) => names[id] ?? 'Someone').join(', ')] : []),
    ...(filters.tags?.length ? [filters.tags.join(', ')] : []),
  ];
}
