/**
 * @file recentSearches.test.ts
 * @description Tests the recent searches list: newest first, no repeats, the limit, empty searches dropped, the label, and reading back from storage.
 * Used by: Vitest.
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { addRecent, readRecents, recentLabel, rememberSearch, RECENT_LIMIT } from './recentSearches';

const search = (q: string, n = 1) => ({ q, filters: {}, n });

describe('addRecent', () => {
  it('puts the newest first and drops an earlier copy', () => {
    const list = addRecent(addRecent(addRecent([], search('floor plan')), search('tiles')), search('Floor plan ', 5));
    expect(list.map((r) => r.q)).toEqual(['Floor plan ', 'tiles']);
    expect(list[0]?.n).toBe(5);
  });

  it('treats the same text with other chips as another search', () => {
    const list = addRecent([search('floor')], { q: 'floor', filters: { kinds: ['pdf'] }, n: 2 });
    expect(list).toHaveLength(2);
  });

  it('keeps at most six and ignores a search with nothing in it', () => {
    let list = [] as ReturnType<typeof addRecent>;
    for (let i = 0; i < RECENT_LIMIT + 3; i++) list = addRecent(list, search(`q${i}`));
    expect(list).toHaveLength(RECENT_LIMIT);
    expect(list[0]?.q).toBe(`q${RECENT_LIMIT + 2}`);
    expect(addRecent(list, search('  '))).toEqual(list);
  });
});

describe('recentLabel', () => {
  it('words the chips, then the text', () => {
    expect(recentLabel({ q: 'floor', n: 3, filters: { kinds: ['pdf'], people: ['u2'] } }, () => 'Mila')).toBe('PDF · from Mila · floor');
    expect(recentLabel(search('tiles'), () => 'x')).toBe('tiles');
  });
});

describe('storage', () => {
  beforeEach(() => localStorage.clear());

  it('reads back what was remembered and survives garbage', () => {
    rememberSearch(search('tiles', 12));
    expect(readRecents()).toEqual([{ q: 'tiles', filters: {}, n: 12 }]);
    localStorage.setItem('drift-recent-searches', '{not json');
    expect(readRecents()).toEqual([]);
    localStorage.setItem('drift-recent-searches', JSON.stringify([{ q: 1 }, 'x', { q: 'ok', n: 2 }]));
    expect(readRecents()).toEqual([{ q: 'ok', filters: {}, n: 2 }]);
  });
});
