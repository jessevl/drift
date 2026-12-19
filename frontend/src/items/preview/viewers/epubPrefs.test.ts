/**
 * @file epubPrefs.test.ts
 * @description Tests the remembered EPUB reading preferences and positions: defaults, round trips, bad stored data, and blocked storage.
 * Used by: Vitest.
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { epubPositionKey, readEpubPrefs, readPosition, writeEpubPrefs, writePosition } from './epubPrefs';

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('epub preferences', () => {
  it('default to pages at the middle size', () => {
    expect(readEpubPrefs()).toEqual({ mode: 'paginated', fontStep: 1 });
  });

  it('round trip', () => {
    writeEpubPrefs({ mode: 'scrolled', fontStep: 2 });
    expect(readEpubPrefs()).toEqual({ mode: 'scrolled', fontStep: 2 });
  });

  it('ignore stored nonsense', () => {
    localStorage.setItem('drift-epub-prefs', JSON.stringify({ mode: 'sideways', fontStep: 9 }));
    expect(readEpubPrefs()).toEqual({ mode: 'paginated', fontStep: 1 });
    localStorage.setItem('drift-epub-prefs', '{not json');
    expect(readEpubPrefs()).toEqual({ mode: 'paginated', fontStep: 1 });
  });
});

describe('epub position', () => {
  it('is kept per file hash', () => {
    writePosition(epubPositionKey('aaa'), 'epubcfi(/6/4)');
    expect(readPosition(epubPositionKey('aaa'))).toBe('epubcfi(/6/4)');
    expect(readPosition(epubPositionKey('bbb'))).toBeNull();
  });

  it('survives blocked storage', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readPosition('k')).toBeNull();
    expect(() => writePosition('k', 'x')).not.toThrow();
    expect(readEpubPrefs().mode).toBe('paginated');
    expect(() => writeEpubPrefs({ mode: 'scrolled', fontStep: 0 })).not.toThrow();
  });
});
