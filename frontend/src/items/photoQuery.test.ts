/**
 * @file photoQuery.test.ts
 * @description Tests Photos' search as Photos' own field and the palette's Photos scope share it: one Filter choice at a time, the server parameters for words, added and only picture matches, the order of a list of matches, and the Photos link with a person and By picture off.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { mediaSearchParams } from '@/api/mediaApi';
import { NO_PHOTO_FILTERS, mediaSearchOf, orderPhotoMatches, photoFiltersActive, photoQueryHref, pictureWords, toggleShow, type PhotoQuery } from './photoQuery';

const query = (patch: Partial<PhotoQuery> = {}): PhotoQuery => ({ ...NO_PHOTO_FILTERS, text: 'beach', ...patch });

describe('photo query', () => {
  it('holds one Filter choice at a time, and a second press goes back to all', () => {
    const favorites = toggleShow(NO_PHOTO_FILTERS, 'favorites');
    expect(favorites.show).toBe('favorites');
    expect(toggleShow(favorites, 'videos').show).toBe('videos');
    expect(toggleShow(favorites, 'favorites').show).toBe('all');
    expect(photoFiltersActive(NO_PHOTO_FILTERS)).toBe(false);
    expect(photoFiltersActive({ ...NO_PHOTO_FILTERS, byPicture: false })).toBe(false);
    expect(photoFiltersActive({ ...NO_PHOTO_FILTERS, person: 'p1' })).toBe(true);
  });

  it('asks the server one way for the words, the words with picture matches, and the picture matches alone', () => {
    const q = query({ show: 'videos', person: 'p1' });
    expect(mediaSearchParams(mediaSearchOf(q, 'none'))).toEqual({ kind: 'video', person: 'p1', q: 'beach' });
    expect(mediaSearchParams(mediaSearchOf(q, 'add'))).toEqual({ kind: 'video', person: 'p1', q: 'beach', pic: '1' });
    expect(mediaSearchParams(mediaSearchOf(q, 'only'))).toEqual({ kind: 'video', person: 'p1', q: 'beach', pic: 'only' });
    // No words, no picture matches.
    expect(mediaSearchParams(mediaSearchOf(query({ text: ' ' }), 'add'))).toEqual({});
  });

  it('asks for a picture search only with By picture on and three letters', () => {
    expect(pictureWords(query())).toBe('beach');
    expect(pictureWords(query({ byPicture: false }))).toBe('');
    expect(pictureWords(query({ text: 'be' }))).toBe('');
  });

  it('lists the word matches first, then the picture matches the words did not find, best first', () => {
    const order = orderPhotoMatches([{ id: 'a' }, { id: 'b' }], [{ id: 'c' }, { id: 'b' }, { id: 'd' }], ['d', 'b', 'c']);
    expect(order.words.map((item) => item.id)).toEqual(['a', 'b']);
    expect(order.pictures.map((item) => item.id)).toEqual(['d', 'c']);
  });

  it('links to the same search in Photos, with a person and By picture off', () => {
    expect(photoQueryHref(query())).toBe('/drive/photos?q=beach');
    expect(photoQueryHref(query({ show: 'favorites', person: 'p1', byPicture: false }), 'days')).toBe('/drive/photos?filter=favorites&zoom=days&q=beach&person=p1&pic=0');
  });
});
