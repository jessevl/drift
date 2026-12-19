/**
 * @file listedTypes.test.ts
 * @description Tests that the client counts and filters a page folder as the page it is listed as (the server does the same), and the filters sent to the server.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { applyFilters, kindOf, listedType, serverFilters, tabCounts } from './filters';

const pageFolder = makeItem({ id: 'pf', type: 'folder', name: 'Budget', index: 'idx', nativeCount: 3 });
const plainFolder = makeItem({ id: 'pl', type: 'folder', name: 'Photos' });
const page = makeItem({ id: 'p', type: 'page', name: 'Note.dpage' });
const pdf = makeItem({ id: 'f', type: 'file', name: 'a.pdf', mime: 'application/pdf' });

describe('page folders in listings', () => {
  it('are pages, not folders', () => {
    expect(listedType(pageFolder)).toBe('page');
    expect(listedType(plainFolder)).toBe('folder');
    expect(kindOf(pageFolder)).toBe('page');
    expect(kindOf(plainFolder)).toBe('folder');
  });

  it('count under Pages in the tab pills', () => {
    expect(tabCounts([pageFolder, plainFolder, page, pdf], {})).toEqual({ all: 4, page: 2, folder: 1, file: 1 });
  });

  it('pass the Pages tab and the page kind filter, and fail the Folders tab', () => {
    const all = [pageFolder, plainFolder, page, pdf];
    expect(applyFilters(all, { tab: 'page' }).map((i) => i.id)).toEqual(['pf', 'p']);
    expect(applyFilters(all, { tab: 'folder' }).map((i) => i.id)).toEqual(['pl']);
    expect(applyFilters(all, { kinds: ['page'] }).map((i) => i.id)).toEqual(['pf', 'p']);
  });
});

describe('serverFilters', () => {
  it('turns the tab into the type and the people into the by ids', () => {
    expect(serverFilters({ tab: 'page', kinds: ['image'], modified: 'week', people: ['u1'], tags: ['red'] })).toEqual({ types: ['page'], kinds: ['image'], modified: 'week', by: ['u1'], tags: ['red'] });
  });

  it('sends nothing for filters that filter nothing', () => {
    expect(serverFilters({ tab: 'all', modified: 'any', kinds: [] })).toEqual({});
  });
});
