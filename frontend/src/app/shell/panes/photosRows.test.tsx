/**
 * @file photosRows.test.tsx
 * @description Tests the Photos pane's library rows: their routes, their counts, and that only the row of the open filter, or of Memories, is current.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { photosLibraryRows } from './photosRows';

const current = (path: string, filter: Parameters<typeof photosLibraryRows>[1]) => photosLibraryRows(path, filter).filter((row) => row.current).map((row) => row.label);

describe('photosLibraryRows', () => {
  it('lists Timeline, Favorites, Albums, Places, Videos, Memories and Duplicates with their routes', () => {
    expect(photosLibraryRows('/drive/photos', 'all').map((row) => [row.label, row.href])).toEqual([
      ['Timeline', '/drive/photos'],
      ['Favorites', '/drive/photos?filter=favorites'],
      ['Albums', '/drive/photos/albums'],
      ['Places', '/drive/photos/map'],
      ['Videos', '/drive/photos?filter=videos'],
      ['Memories', '/drive/photos/memories'],
      ['Duplicates', '/drive/photos/duplicates'],
    ]);
  });

  it('marks one row current', () => {
    expect(current('/drive/photos', 'all')).toEqual(['Timeline']);
    expect(current('/drive/photos', 'videos')).toEqual(['Videos']);
    expect(current('/drive/photos/memories', 'all')).toEqual(['Memories']);
    expect(current('/drive/photos/memory/abc', 'all')).toEqual(['Memories']);
    expect(current('/drive/photos/albums', 'all')).toEqual(['Albums']);
    expect(current('/drive/photos/duplicates', 'all')).toEqual(['Duplicates']);
    // The Places row opens the map, so the Places filter of the timeline marks no row.
    expect(current('/drive/photos/map', 'all')).toEqual(['Places']);
    expect(current('/drive/photos', 'places')).toEqual([]);
  });

  it('shows each count that has arrived, Timeline included, and none for Places', () => {
    const rows = photosLibraryRows('/drive/photos', 'all', { timeline: 506, favorites: 12, albums: 14, videos: 3, memories: 4, duplicates: 7 });
    expect(rows.map((row) => [row.label, row.count])).toEqual([
      ['Timeline', 506],
      ['Favorites', 12],
      ['Albums', 14],
      ['Places', undefined],
      ['Videos', 3],
      ['Memories', 4],
      ['Duplicates', 7],
    ]);
  });

  it('orders the rows with People on', () => {
    expect(photosLibraryRows('/drive/photos', 'all', {}, true).map((row) => row.label)).toEqual(['Timeline', 'Favorites', 'Albums', 'People', 'Places', 'Videos', 'Memories', 'Duplicates']);
  });

  it('adds People after Albums only while People is on, current on its pages', () => {
    expect(photosLibraryRows('/drive/photos', 'all').some((row) => row.key === 'people')).toBe(false);
    const rows = photosLibraryRows('/drive/photos/people/abc', 'all', { people: 23 }, true);
    expect(rows.map((row) => row.label).slice(2, 4)).toEqual(['Albums', 'People']);
    expect(rows.find((row) => row.key === 'people')).toMatchObject({ href: '/drive/photos/people', current: true, count: 23 });
    expect(photosLibraryRows('/drive/photos/people/review', 'all', {}, true).filter((row) => row.current).map((row) => row.label)).toEqual(['People']);
  });
});
