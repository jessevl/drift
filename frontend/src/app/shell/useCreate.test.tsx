/**
 * @file useCreate.test.tsx
 * @description A page made in a chosen place (the tree's +, the add menu) opens at once with its title taking the keys typed meanwhile, and is not announced, on the desktop as on a phone; a folder made there still says where it went, with Change.
 */
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { useItemsStore } from '@/stores/itemsStore';
import { useRenameStore } from '@/stores/renameStore';
import { useToastStore } from '@frameer/components';
import { takeTitleKeys } from '@/lib/titleKeyHold';
import type { CreatePlace } from './createPlaces';
import { createMenu } from './createActions';

const goToItem = vi.hoisted(() => vi.fn());
vi.mock('../useRouterNavigation', () => ({ useRouterNavigation: () => ({ pathname: '/pages', goToItem, goToDrive: vi.fn() }) }));

const { useCreate } = await import('./useCreate');

const place: CreatePlace = { key: 'inside', kind: 'inside', label: 'Inside this page', detail: '', where: 'inside Quotes', pageId: 'quotes' };

beforeEach(() => {
  goToItem.mockReset();
  useToastStore.getState().clearAll();
  useRenameStore.getState().stop();
  // A desktop window.
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
});

function entryOf(type: string) {
  const entry = createMenu().find((candidate) => candidate.type === type);
  if (!entry) throw new Error(`no ${type} entry`);
  return entry;
}

describe('useCreate', () => {
  it('opens a page made inside a page with its title taking the typing, and does not announce it on the desktop', async () => {
    const created = makeItem({ id: 'new', type: 'page', name: 'Untitled.dpage', parent: 'quotes-folder' });
    useItemsStore.setState({ ensurePageFolder: vi.fn().mockResolvedValue('quotes-folder'), createItem: vi.fn().mockResolvedValue(created) });
    const { result } = renderHook(() => useCreate());
    const made = act(() => result.current.run(entryOf('page'), { place }));
    // Keys typed while the page is being made are held for its title.
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Q', bubbles: true, cancelable: true }));
    await made;
    expect(goToItem).toHaveBeenCalledWith('new');
    expect(useRenameStore.getState()).toMatchObject({ renamingId: 'new', surface: 'stage' });
    expect(useToastStore.getState().toasts).toEqual([]);
    expect(takeTitleKeys()).toEqual(['Q']);
  });

  it('still says where a folder made in a chosen place went', async () => {
    const created = makeItem({ id: 'f', type: 'folder', name: 'Folder', parent: 'quotes-folder' });
    useItemsStore.setState({ ensurePageFolder: vi.fn().mockResolvedValue('quotes-folder'), createItem: vi.fn().mockResolvedValue(created) });
    const { result } = renderHook(() => useCreate());
    await act(() => result.current.run(entryOf('folder'), { place }));
    expect(useToastStore.getState().toasts.map((toast) => toast.message)).toEqual(['Folder added inside Quotes']);
  });
});
