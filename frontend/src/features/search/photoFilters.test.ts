/**
 * @file photoFilters.test.ts
 * @description Tests the palette's Photos scope rows: the capture date line, and the entries: word matches, picture matches, then "Show in Photos" with the whole search (person and By picture too).
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import type { Item } from '@/items/types';
import { makeItem } from '@/test-utils/items';
import { NO_PHOTO_FILTERS, type PhotoQuery } from '@/items/photoQuery';
import { photoEntries, takenLabel } from './photoFilters';

const beach: PhotoQuery = { ...NO_PHOTO_FILTERS, text: 'beach' };
const photo = (id: string, extra: Partial<Item> = {}) => makeItem({ id, name: `${id}.jpg`, mime: 'image/jpeg', takenAt: '2024-06-12 10:00:00.000Z', ...extra });

describe('photo rows', () => {
  it('dates a photo by the day it was taken where it was taken', () => {
    expect(takenLabel({ takenAt: '2024-06-12 23:30:00.000Z', takenLocal: '2024-06-13 01:30:00.000Z' })).toBe('13 Jun 2024');
    expect(takenLabel({ takenAt: '', takenLocal: undefined })).toBe('');
  });
});

describe('photoEntries', () => {
  it('lists the word matches, then the picture matches, then Show in Photos', () => {
    const entries = photoEntries([photo('beach-day'), photo('faro')], [photo('IMG_1', { mime: 'video/mp4' })], beach);
    expect(entries.map((entry) => [entry.group, entry.title])).toEqual([
      ['By name, place or date', 'beach-day.jpg'],
      ['By name, place or date', 'faro.jpg'],
      ['By picture', 'IMG_1.jpg'],
      ['Commands', 'Show “beach” in Photos'],
    ]);
    expect(entries[2]?.subtitle).toBe('Video · 12 Jun 2024');
    expect(entries[0]?.highlight).toBe(true);
    expect(entries[2]?.highlight).toBe(false);
    expect(entries[3]?.action).toEqual({ kind: 'go', to: '/drive/photos?q=beach' });
    expect(entries.every((entry) => entry.scope === 'photos')).toBe(true);
  });

  it('offers no Show in Photos when nothing was found', () => {
    expect(photoEntries([], [], { ...beach, text: 'zebra' })).toEqual([]);
  });

  it('carries a person and By picture off to Photos', () => {
    const entries = photoEntries([photo('a')], [], { ...beach, person: 'p1', byPicture: false });
    expect(entries.at(-1)?.action).toEqual({ kind: 'go', to: '/drive/photos?q=beach&person=p1&pic=0' });
  });
});
