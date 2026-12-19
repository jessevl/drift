/**
 * @file photoQuery.ts
 * @description Photos' search as one thing, shared by Photos' own search field and the palette's Photos scope so they always find the same photos: the words, one of Photos' Filter choices, a person and whether photos are also found by picture; the server parameters they become (one `MediaSearch`, sent to `GET /api/media` and its summary); the order of a list of matches (the word matches as the server sends them, newest first, then the picture matches the words did not find, best first); and the Photos link that shows the same search. The timeline lays the same photos out by day.
 * Used by: the Photos view and its search field, the palette's Photos scope.
 */
import type { MediaFilter, MediaSearch } from '@/api/mediaApi';
import { photosHref, type Zoom } from '@/lib/photosZoom';

export interface PhotoFilters {
  /** One of Photos' Filter choices; `all` when none is picked. */
  show: MediaFilter;
  /** A person's id (People), or null. */
  person: string | null;
  /** Also find photos by what their picture shows (Compass). */
  byPicture: boolean;
}

export interface PhotoQuery extends PhotoFilters {
  /** The words typed. */
  text: string;
}

export const NO_PHOTO_FILTERS: PhotoFilters = { show: 'all', person: null, byPicture: true };

/** Photos' Filter choices, in its own order and words. */
export const PHOTO_SHOWS: ReadonlyArray<{ id: Exclude<MediaFilter, 'all'>; label: string }> = [
  { id: 'favorites', label: 'Favorites' },
  { id: 'videos', label: 'Videos' },
  { id: 'screenshots', label: 'Screenshots' },
  { id: 'places', label: 'Places' },
  { id: 'nolocation', label: 'No location' },
];

/** A Filter choice or a person narrows the photos (By picture only adds to them). */
export function photoFiltersActive(filters: PhotoFilters): boolean {
  return filters.show !== 'all' || filters.person !== null;
}

/** Picks a Filter choice, or puts it back to all when it was the one picked (one at a time, as Photos' Filter). */
export function toggleShow<T extends PhotoFilters>(filters: T, show: Exclude<MediaFilter, 'all'>): T {
  return { ...filters, show: filters.show === show ? 'all' : show };
}

/** The words a picture search is asked for: none when By picture is off or fewer than three letters are typed. */
export function pictureWords(query: PhotoQuery): string {
  const text = query.text.trim();
  return query.byPicture && text.length >= 3 ? text : '';
}

/**
 * The server's question. `pictures`: `none` for the word matches only, `add` to add the remembered picture matches
 * (the timeline), `only` for the picture matches alone (the palette's "By picture" group).
 */
export function mediaSearchOf(query: PhotoQuery, pictures: 'none' | 'add' | 'only'): MediaSearch {
  const text = query.text.trim();
  return {
    filter: query.show,
    ...(query.person ? { person: query.person } : {}),
    ...(text ? { q: text } : {}),
    ...(text && pictures !== 'none' ? { pic: pictures === 'only' ? ('only' as const) : true } : {}),
  };
}

/** A list of matches: the word matches in the server's order, then the picture matches the words did not find, in the order the picture search ranked them. */
export function orderPhotoMatches<T extends { id: string }>(words: readonly T[], pictures: readonly T[], ranked: readonly string[]): { words: T[]; pictures: T[] } {
  const listed = new Set(words.map((item) => item.id));
  const rank = new Map(ranked.map((id, i) => [id, i]));
  const extra = pictures.filter((item) => !listed.has(item.id)).sort((a, b) => (rank.get(a.id) ?? ranked.length) - (rank.get(b.id) ?? ranked.length));
  return { words: [...words], pictures: extra };
}

/** The Photos link that shows the same search: its words, Filter choice, person and, when off, By picture. */
export function photoQueryHref(query: PhotoQuery, zoom?: Zoom): string {
  return photosHref(query.show, zoom, query.text.trim(), { byPicture: query.byPicture, person: query.person });
}
