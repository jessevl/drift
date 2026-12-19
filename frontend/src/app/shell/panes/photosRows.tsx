/**
 * @file photosRows.tsx
 * @description The library rows that lead the Photos pane: Timeline, Favorites, Albums, People (only while People is on in the workspace), Places (the map), Videos, Memories and Duplicates (groups to review). Each row but Places shows how many it holds: Timeline every photo and video, the others their own; Places is the map, and the number of photos with a position said nothing, so it has none. Timeline and the filters are the same route with a `filter` in its query, so each row is current only for its own filter; Memories covers its list and the stories below it.
 * Kept apart from the pane so the current-route rule is unit-testable.
 * Used by: PhotosPane.
 */
import type { MediaFilter } from '@/api/mediaApi';
import type { LineName } from '@frameer/icons/LineIcon';
import type { ReactNode } from 'react';
import { ALBUMS_HREF, DUPLICATES_HREF, MAP_HREF, MEMORIES_HREF, PEOPLE_HREF, photosHref } from '@/lib/photosZoom';
import type { TreeRowData } from '../tree/treeKeys';
import { PaneIcon } from './PaneParts';

const isPeople = (pathname: string) => pathname === PEOPLE_HREF || pathname.startsWith(`${PEOPLE_HREF}/`);
const isMemories = (pathname: string) => pathname === MEMORIES_HREF || pathname.startsWith('/drive/photos/memory/');

/** What each row counts, when known (a row shows no number until its count has arrived). */
export interface LibraryCounts {
  favorites?: number;
  albums?: number;
  /** Named people; set only while People is on, which is what shows the row. */
  people?: number;
  videos?: number;
  /** Every photo and video the timeline shows. */
  timeline?: number;
  memories?: number;
  /** Duplicate groups waiting for review (a cached figure; absent until counted). */
  duplicates?: number;
}

/** People draws Frameer's people line icon like the other rows, so it has their weight and ink. */
const peopleIcon: ReactNode = <PaneIcon name="people" />;

/** `peopleOn` adds the People row after Albums. */
export function photosLibraryRows(pathname: string, filter: MediaFilter, counts: LibraryCounts = {}, peopleOn = false): TreeRowData[] {
  const onTimeline = pathname === '/drive/photos';
  const row = (key: string, label: string, href: string, icon: ReactNode, current: boolean, count?: number): TreeRowData => ({ key, depth: 0, label, href, icon, current, ...(count === undefined ? {} : { count }) });
  const line = (name: LineName) => <PaneIcon name={name} />;
  return [
    row('timeline', 'Timeline', photosHref('all'), line('timeline'), onTimeline && filter === 'all', counts.timeline),
    row('favorites', 'Favorites', photosHref('favorites'), line('heart'), onTimeline && filter === 'favorites', counts.favorites),
    row('albums', 'Albums', ALBUMS_HREF, line('albums'), pathname === ALBUMS_HREF, counts.albums),
    ...(peopleOn ? [row('people', 'People', PEOPLE_HREF, peopleIcon, isPeople(pathname), counts.people)] : []),
    row('places', 'Places', MAP_HREF, line('places'), pathname === MAP_HREF),
    row('videos', 'Videos', photosHref('videos'), line('videos'), onTimeline && filter === 'videos', counts.videos),
    row('memories', 'Memories', MEMORIES_HREF, line('memories'), isMemories(pathname), counts.memories),
    row('duplicates', 'Duplicates', DUPLICATES_HREF, line('duplicates'), pathname === DUPLICATES_HREF, counts.duplicates),
  ];
}
