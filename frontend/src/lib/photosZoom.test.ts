/**
 * @file photosZoom.test.ts
 * @description The Photos link: filter, zoom and the search words (`q`) survive parsing and building a link; unknown values do not.
 */
import { describe, expect, it } from 'vitest';
import { parsePhotosSearch, photosHref } from './photosZoom';

describe('Photos link', () => {
  it('keeps the search words, trimmed, and drops empty ones', () => {
    expect(parsePhotosSearch({ q: '  portugal sony ' })).toEqual({ q: 'portugal sony' });
    expect(parsePhotosSearch({ q: '   ' })).toEqual({});
    expect(parsePhotosSearch({ q: 5 })).toEqual({});
  });

  it('builds a link with the words encoded, and none without them', () => {
    expect(photosHref('all', 'days', 'june 2024')).toBe('/drive/photos?zoom=days&q=june%202024');
    expect(photosHref('favorites')).toBe('/drive/photos?filter=favorites');
  });

  it('carries a person and By picture off, and reads them back', () => {
    expect(photosHref('videos', undefined, 'beach', { byPicture: false, person: 'p1' })).toBe('/drive/photos?filter=videos&q=beach&person=p1&pic=0');
    // By picture off means nothing without words.
    expect(photosHref('all', undefined, '', { byPicture: false })).toBe('/drive/photos');
    expect(parsePhotosSearch({ q: 'beach', pic: '0', person: 'p1' })).toEqual({ q: 'beach', pic: false, person: 'p1' });
    expect(parsePhotosSearch(parsePhotosSearch({ q: 'beach', pic: 0 }) as Record<string, unknown>)).toEqual({ q: 'beach', pic: false });
    expect(parsePhotosSearch({ pic: '1', person: 'bad id!' })).toEqual({});
  });
});
