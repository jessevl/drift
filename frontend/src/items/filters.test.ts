/**
 * @file filters.test.ts
 * @description Tests applying the filters to a listing, the counts of the tab pills, collecting tags and people, and the board's grouping by tag.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { applyFilters, collectKinds, collectPeople, collectTags, matchesFilters, tabCounts } from './filters';

const NOW = Date.parse('2026-03-10T12:00:00.000Z');
const ago = (hours: number) => new Date(NOW - hours * 3600_000).toISOString().replace('T', ' ');

const items = [
  makeItem({ id: 'a', type: 'folder', name: 'Alpha', updated: ago(1), updatedBy: 'u1', tags: ['work'] }),
  makeItem({ id: 'b', type: 'page', name: 'Budget.dpage', updated: ago(30), updatedBy: 'u2', tags: ['work', 'money'] }),
  makeItem({ id: 'c', type: 'file', name: 'scan.pdf', updated: ago(24 * 10), updatedBy: 'u1' }),
  makeItem({ id: 'd', type: 'file', name: 'photo.png', updated: ago(24 * 100), updatedBy: 'u1', tags: ['holiday'] }),
];

const ids = (list: readonly { id: string }[]) => list.map((i) => i.id);

describe('applyFilters', () => {
  it('returns everything for no filters', () => {
    expect(ids(applyFilters(items, {}, NOW))).toEqual(['a', 'b', 'c', 'd']);
    expect(ids(applyFilters(items, { tab: 'all', modified: 'any' }, NOW))).toEqual(['a', 'b', 'c', 'd']);
  });

  it('filters by the tab pill (item type)', () => {
    expect(ids(applyFilters(items, { tab: 'file' }, NOW))).toEqual(['c', 'd']);
    expect(ids(applyFilters(items, { tab: 'folder' }, NOW))).toEqual(['a']);
  });

  it('filters by kind, so a PDF is told from a photo', () => {
    expect(ids(applyFilters(items, { kinds: ['pdf'] }, NOW))).toEqual(['c']);
    expect(ids(applyFilters(items, { kinds: ['pdf', 'image'] }, NOW))).toEqual(['c', 'd']);
  });

  it('filters by how recently an item changed', () => {
    expect(ids(applyFilters(items, { modified: 'today' }, NOW))).toEqual(['a']);
    expect(ids(applyFilters(items, { modified: 'week' }, NOW))).toEqual(['a', 'b']);
    expect(ids(applyFilters(items, { modified: 'month' }, NOW))).toEqual(['a', 'b', 'c']);
    expect(ids(applyFilters(items, { modified: 'year' }, NOW))).toEqual(['a', 'b', 'c', 'd']);
  });

  it('filters by who changed it and by tag (any of the tags)', () => {
    expect(ids(applyFilters(items, { people: ['u2'] }, NOW))).toEqual(['b']);
    expect(ids(applyFilters(items, { tags: ['work'] }, NOW))).toEqual(['a', 'b']);
    expect(ids(applyFilters(items, { tags: ['money', 'holiday'] }, NOW))).toEqual(['b', 'd']);
  });

  it('combines the filters', () => {
    expect(ids(applyFilters(items, { tab: 'file', people: ['u1'], modified: 'month' }, NOW))).toEqual(['c']);
  });

  it('treats an unreadable date as too old for a date filter', () => {
    const odd = makeItem({ id: 'x', updated: 'never' });
    expect(matchesFilters(odd, { modified: 'year' }, NOW)).toBe(false);
  });
});

describe('tabCounts', () => {
  it('counts each type, ignoring the tab but not the other filters', () => {
    expect(tabCounts(items, {}, NOW)).toMatchObject({ all: 4, folder: 1, page: 1, file: 2 });
    expect(tabCounts(items, { tab: 'file', people: ['u1'] }, NOW)).toMatchObject({ all: 3, folder: 1, file: 2 });
    expect(tabCounts(items, { tags: ['work'] }, NOW)).toMatchObject({ all: 2, folder: 1, page: 1 });
  });
});

describe('collecting values for the chips', () => {
  it('lists tags most used first, then by name', () => {
    expect(collectTags(items)).toEqual(['work', 'holiday', 'money']);
  });

  it('lists the kinds and people present', () => {
    expect(collectKinds(items)).toEqual(['folder', 'image', 'page', 'pdf']);
    expect(collectPeople(items)).toEqual(['u1', 'u2']);
  });
});
