/**
 * @file discardUntouched.test.ts
 * @description Which pages count as untouched, and that leaving one trashes it while a touched one stays.
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Item } from '@/items/types';
import { markFreshPage, markPageEdited } from '@/lib/freshPages';

const trashItem = vi.fn(() => Promise.resolve());
vi.mock('@/api/itemsApi', () => ({ purgeTrashItem: vi.fn(() => Promise.resolve()) }));
const state: { byId: Record<string, Partial<Item>>; trashItem: typeof trashItem } = { byId: {}, trashItem };
vi.mock('@/stores/itemsStore', () => ({ useItemsStore: { getState: () => state } }));

const { discardIfUntouched, isUntouched } = await import('./discardUntouched');

const page = (over: Partial<Item> = {}): Item => ({ id: 'page9', name: 'Untitled (2)', icon: '', cover: null, tags: null, parent: '', deleted: false, ...over }) as Item;

describe('isUntouched', () => {
  it('is true for the page as it was made', () => {
    expect(isUntouched(page(), 'Untitled (2)', false, false)).toBe(true);
  });
  it('is false once it was renamed, typed in, decorated, tagged, given a subpage, or is not one made here', () => {
    expect(isUntouched(page({ name: 'Trip' }), 'Untitled (2)', false, false)).toBe(false);
    expect(isUntouched(page(), 'Untitled (2)', true, false)).toBe(false);
    expect(isUntouched(page({ icon: 'star' }), 'Untitled (2)', false, false)).toBe(false);
    expect(isUntouched(page({ cover: { kind: 'x' } }), 'Untitled (2)', false, false)).toBe(false);
    expect(isUntouched(page({ tags: ['a'] }), 'Untitled (2)', false, false)).toBe(false);
    expect(isUntouched(page(), 'Untitled (2)', false, true)).toBe(false);
    expect(isUntouched(page(), undefined, false, false)).toBe(false);
  });
});

describe('discardIfUntouched', () => {
  beforeEach(() => {
    trashItem.mockClear();
    state.byId = { page9: page() };
  });
  it('trashes a new page that was only opened', () => {
    window.history.pushState({}, '', '/pages');
    markFreshPage('page9', 'Untitled (2)');
    discardIfUntouched('page9');
    expect(trashItem).toHaveBeenCalledWith('page9');
  });
  it('keeps a page whose view was only rebuilt, while it is still the page on screen', () => {
    markFreshPage('page9', 'Untitled (2)');
    window.history.pushState({}, '', '/i/page9');
    discardIfUntouched('page9');
    expect(trashItem).not.toHaveBeenCalled();
    window.history.pushState({}, '', '/pages');
  });
  it('keeps one that was typed in, and a page that was not made in this visit', () => {
    window.history.pushState({}, '', '/pages');
    markFreshPage('page9', 'Untitled (2)');
    markPageEdited('page9');
    discardIfUntouched('page9');
    discardIfUntouched('page9');
    expect(trashItem).not.toHaveBeenCalled();
  });
});
