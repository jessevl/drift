/**
 * @file useViewSettings.test.tsx
 * @description Tests where a folder keeps its view: a synced folder in its own item (so it follows the folder), the workspace root and unsynced folders on this device, with the defaults of each kind, and that one folder's choices never reach another.
 * Used by: Vitest.
 */
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { useItemsStore } from '@/stores/itemsStore';
import { useViewPrefsStore } from '@/stores/viewPrefsStore';
import { useViewSettings } from './useViewSettings';

vi.mock('@frameer/components', async (importOriginal) => ({ ...(await importOriginal<typeof import('@frameer/components')>()), toastError: vi.fn() }));

beforeEach(() => {
  useItemsStore.getState().reset();
  useViewPrefsStore.setState({ prefs: {} });
});

describe('a synced folder', () => {
  it('reads its settings from its item and the defaults for the rest', () => {
    useItemsStore.getState().applyBulkLoad([makeItem({ id: 'f', type: 'folder', viewSettings: { mode: 'grid' } })]);
    const { result } = renderHook(() => useViewSettings('f'));
    expect(result.current.view).toMatchObject({ mode: 'grid', sort: { by: 'name', dir: 'asc' }, columns: ['people', 'tags', 'modified', 'size'] });
  });

  it('shows a page folder as a list by default', () => {
    useItemsStore.getState().applyBulkLoad([makeItem({ id: 'f', type: 'folder', index: 'idx' }), makeItem({ id: 'g', type: 'folder' })]);
    expect(renderHook(() => useViewSettings('f')).result.current.view.mode).toBe('list');
    expect(renderHook(() => useViewSettings('g')).result.current.view.mode).toBe('table');
  });

  it('saves changes in its item through the store, keeping what else is set', () => {
    useItemsStore.getState().applyBulkLoad([makeItem({ id: 'f', type: 'folder', viewSettings: { mode: 'grid', sort: { by: 'size', dir: 'desc' } } })]);
    const update = vi.spyOn(useItemsStore.getState(), 'updateItem').mockResolvedValue();
    const { result } = renderHook(() => useViewSettings('f'));
    act(() => result.current.update({ filters: { tab: 'page' } }));
    expect(update).toHaveBeenCalledWith('f', { viewSettings: { mode: 'grid', sort: { by: 'size', dir: 'desc' }, filters: { tab: 'page' } } });
    expect(useViewPrefsStore.getState().prefs).toEqual({});
  });

  it('falls back to what this device remembers while the folder has no settings of its own', () => {
    useViewPrefsStore.setState({ prefs: { f: { mode: 'visual' } } });
    useItemsStore.getState().applyBulkLoad([makeItem({ id: 'f', type: 'folder', viewSettings: null })]);
    expect(renderHook(() => useViewSettings('f')).result.current.view.mode).toBe('visual');
    // Once it has its own, those win.
    useItemsStore.getState().applyBulkLoad([makeItem({ id: 'f', type: 'folder', viewSettings: { mode: 'grid' } })]);
    expect(renderHook(() => useViewSettings('f')).result.current.view.mode).toBe('grid');
  });

  it('ignores stored settings it does not understand', () => {
    useItemsStore.getState().applyBulkLoad([makeItem({ id: 'f', type: 'folder', viewSettings: { mode: 'carousel' } as never })]);
    expect(renderHook(() => useViewSettings('f')).result.current.view.mode).toBe('table');
  });
});

describe('the workspace root and unsynced folders', () => {
  it('keep their settings on this device, and read them back', () => {
    const update = vi.spyOn(useItemsStore.getState(), 'updateItem');
    const root = renderHook(() => useViewSettings(''));
    act(() => root.result.current.update({ mode: 'visual' }));
    expect(update).not.toHaveBeenCalled();
    expect(root.result.current.view.mode).toBe('visual');

    const lazy = renderHook(() => useViewSettings('not-synced'));
    expect(lazy.result.current.view.mode).toBe('table');
    act(() => lazy.result.current.update({ sort: { by: 'updated', dir: 'desc' } }));
    expect(lazy.result.current.view.sort).toEqual({ by: 'updated', dir: 'desc' });
    expect(Object.keys(useViewPrefsStore.getState().prefs).sort()).toEqual(['not-synced', 'root']);
  });

  it('keep one folder’s choices from reaching another', () => {
    const a = renderHook(() => useViewSettings('a'));
    const b = renderHook(() => useViewSettings('b'));
    act(() => a.result.current.update({ mode: 'grid' }));
    expect(a.result.current.view.mode).toBe('grid');
    expect(b.result.current.view.mode).toBe('table');
  });

  it('merge a change into what the folder already remembers', () => {
    const { result } = renderHook(() => useViewSettings(''));
    act(() => result.current.update({ mode: 'grid' }));
    act(() => result.current.update({ filters: { tags: ['x'] } }));
    expect(result.current.view).toMatchObject({ mode: 'grid', filters: { tags: ['x'] } });
  });

  it('survive in the persisted store under a drift- key', () => {
    const { result } = renderHook(() => useViewSettings(''));
    act(() => result.current.update({ mode: 'grid' }));
    expect(JSON.parse(localStorage.getItem('drift-view-prefs') ?? '{}').state.prefs.root).toEqual({ mode: 'grid' });
  });
});
