/**
 * @file tagUtils.test.ts
 * @description Unit tests for the task tag helpers.
 * Ported from planneer@a73f6b2:frontend/src/lib/tagUtils.test.ts
 */
import { describe, it, expect } from 'vitest';
import { collectTagsScoped, getUniqueTags, groupByTag, parseTags, sortByTag } from './tagUtils';

describe('tagUtils', () => {
  describe('sortByTag', () => {
    it('sorts items alphabetically by tag', () => {
      const sorted = sortByTag([{ tag: 'zebra' }, { tag: 'apple' }, { tag: 'monkey' }]);
      expect(sorted.map((i) => i.tag)).toEqual(['apple', 'monkey', 'zebra']);
    });

    it('puts items without tags last', () => {
      const sorted = sortByTag([{ tag: 'work' }, { tag: undefined }, { tag: 'personal' }]);
      expect(sorted.map((i) => i.tag)).toEqual(['personal', 'work', undefined]);
    });

    it('does not mutate the original array', () => {
      const items = [{ tag: 'b' }, { tag: 'a' }];
      const sorted = sortByTag(items);
      expect(items[0]?.tag).toBe('b');
      expect(sorted[0]?.tag).toBe('a');
    });
  });

  describe('groupByTag', () => {
    it('groups items by their tag', () => {
      const groups = groupByTag([{ tag: 'work' }, { tag: 'personal' }, { tag: 'work' }]);
      expect(groups.get('work')?.length).toBe(2);
      expect(groups.get('personal')?.length).toBe(1);
    });

    it('groups untagged items under the empty string', () => {
      const groups = groupByTag([{ tag: 'work' }, { tag: undefined }, {}]);
      expect(groups.get('')?.length).toBe(2);
    });
  });

  describe('parseTags', () => {
    it('splits, trims and drops empty entries', () => {
      expect(parseTags('a, b ,, c')).toEqual(['a', 'b', 'c']);
    });

    it('gives [] for empty input', () => {
      expect(parseTags('')).toEqual([]);
      expect(parseTags(undefined)).toEqual([]);
      expect(parseTags(null)).toEqual([]);
    });
  });

  describe('getUniqueTags', () => {
    it('returns unique tags sorted alphabetically', () => {
      expect(getUniqueTags([{ tag: 'work' }, { tag: 'personal' }, { tag: 'work' }, { tag: 'urgent' }])).toEqual(['personal', 'urgent', 'work']);
    });

    it('reads comma-joined tags and ignores empty ones', () => {
      expect(getUniqueTags([{ tag: 'a, b' }, { tag: undefined }, { tag: '' }])).toEqual(['a', 'b']);
    });
  });

  describe('collectTagsScoped', () => {
    const tasks = [
      { tag: 'work', list: 'list1' },
      { tag: 'personal', list: 'list2' },
      { tag: 'urgent', list: 'list1' },
    ];

    it('returns all tags when there is no list', () => {
      expect(collectTagsScoped(tasks)).toEqual(['personal', 'urgent', 'work']);
    });

    it('filters to the list when one is given', () => {
      expect(collectTagsScoped(tasks, 'list1')).toEqual(['urgent', 'work']);
    });

    it('returns all tags when showAllTags is true', () => {
      expect(collectTagsScoped(tasks, 'list1', true)).toEqual(['personal', 'urgent', 'work']);
    });
  });
});
