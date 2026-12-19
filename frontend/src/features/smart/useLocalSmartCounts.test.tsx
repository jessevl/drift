/**
 * @file useLocalSmartCounts.test.tsx
 * @description Local counts: a smart folder is counted from the stores and follows an edit made here, with no network; a folder that needs the server (files, text, who opened what) is left out.
 */
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptySmartDoc, type SmartDoc } from '@/items/smartDoc';
import { makeItem } from '@/test-utils/items';

vi.mock('@/sync/adapter', () => ({ offlineUpdateItem: vi.fn() }));
vi.mock('@/sync/engine', () => ({ syncEngine: { subscribe: () => () => undefined } }));
vi.mock('@/api', () => ({ getCurrentUserId: () => 'u1' }));

const { useLocalSmartCounts, countsLocally } = await import('./useLocalSmartCounts');
const { useItemsStore } = await import('@/stores/itemsStore');

const open = (show: SmartDoc['show'], rules: SmartDoc['root']['rules']): SmartDoc => ({ ...emptySmartDoc(), show, root: { op: 'all', rules } });

beforeEach(() => {
  useItemsStore.getState().applyBulkLoad([
    makeItem({ id: 'p1', type: 'page', name: 'Plan.dpage', tags: ['tax'] }),
    makeItem({ id: 'p2', type: 'page', name: 'Notes.dpage', tags: ['tax'] }),
    makeItem({ id: 'p3', type: 'page', name: 'Other.dpage' }),
  ]);
});

describe('useLocalSmartCounts', () => {
  const taxPages = open(['page'], [{ field: 'tag', op: 'has_any', value: ['tax'] }]);

  it('counts a smart folder from the device and follows a local edit', () => {
    const entries = [{ key: 'k', doc: taxPages }];
    const { result } = renderHook(() => useLocalSmartCounts(entries));
    expect(result.current).toEqual({ k: 2 });
    act(() => useItemsStore.getState().applyBulkLoad([makeItem({ id: 'p1', type: 'page', name: 'Plan.dpage', tags: ['tax'] }), makeItem({ id: 'p2', type: 'page', name: 'Notes.dpage', tags: ['tax'] }), makeItem({ id: 'p3', type: 'page', name: 'Other.dpage', tags: ['tax'] })]));
    expect(result.current).toEqual({ k: 3 });
  });

  it('leaves out folders that need the server', () => {
    const files = open(['file'], []);
    const text = open(['page'], [{ field: 'text', op: 'contains', value: 'tax' }]);
    const opened = open(['page'], [{ field: 'opened', op: 'never' }]);
    const entries = [files, text, opened, taxPages].map((doc, i) => ({ key: `k${i}`, doc }));
    const { result } = renderHook(() => useLocalSmartCounts(entries));
    expect(Object.keys(result.current)).toEqual(['k3']);
    expect([files, text, opened, taxPages].map(countsLocally)).toEqual([false, false, false, true]);
  });
});
