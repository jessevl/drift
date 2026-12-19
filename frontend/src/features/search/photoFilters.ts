/**
 * @file photoFilters.ts
 * @description The palette's Photos scope as rows: the photos found by their words ("By name, place or date") and then those found by picture, each with "Photo · 12 Jun 2024" under its name, and last "Show “…” in Photos", the same search in the Photos timeline. What is searched, the filters and the order come from items/photoQuery.ts, which Photos' own search uses too.
 * Used by: the command palette.
 */
import { photoFiltersActive, photoQueryHref, type PhotoQuery } from '@/items/photoQuery';
import type { Item } from '@/items/types';
import type { PaletteEntry } from './paletteEntries';

/** "12 Jun 2024", in the day the photo was taken where it was taken. */
export function takenLabel(item: Pick<Item, 'takenAt' | 'takenLocal'>): string {
  const when = item.takenLocal || item.takenAt;
  const time = when ? Date.parse(when.replace(' ', 'T')) : NaN;
  if (Number.isNaN(time)) return '';
  return new Date(time).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

function photoEntry(item: Item, group: 'By name, place or date' | 'By picture'): PaletteEntry {
  const video = item.mime.startsWith('video/');
  const date = takenLabel(item);
  return {
    id: `photo-${group === 'By picture' ? 'picture' : 'words'}-${item.id}`,
    group,
    scope: 'photos',
    title: item.name,
    subtitle: [video ? 'Video' : 'Photo', date].filter(Boolean).join(' · '),
    type: item.type,
    icon: item.icon || undefined,
    mime: item.mime || undefined,
    ...(item.thumbs ? { thumbs: item.thumbs } : {}),
    highlight: group !== 'By picture',
    action: { kind: 'open', id: item.id, type: item.type },
  };
}

/** The Photos scope's entries: the word matches, then the picture matches (both already in order, items/photoQuery.ts), then "Show in Photos". */
export function photoEntries(words: readonly Item[], pictures: readonly Item[], query: PhotoQuery): PaletteEntry[] {
  const out = [...words.map((item) => photoEntry(item, 'By name, place or date')), ...pictures.map((item) => photoEntry(item, 'By picture'))];
  const text = query.text.trim();
  if (out.length > 0 && (text !== '' || photoFiltersActive(query))) {
    out.push({ id: 'photos-open', group: 'Commands', scope: 'photos', title: text ? `Show “${text}” in Photos` : 'Show in Photos', subtitle: 'The timeline, with its grid and scrubber', action: { kind: 'go', to: photoQueryHref(query) } });
  }
  return out;
}
