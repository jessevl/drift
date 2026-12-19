/**
 * @file usePageFolderState.test.tsx
 * @description Tests that a page folder can turn back into a page only when no subpage is on the device, even while the folder's counters still read "only the index" (they arrive after the pages and can lag).
 * Used by: Vitest.
 */
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { useItemsStore } from '@/stores/itemsStore';
import { usePageFolderState } from './usePageFolderState';

beforeEach(() => {
  useItemsStore.getState().reset();
});

describe('canConvertBack', () => {
  it('is true for a folder that holds only its index', () => {
    const index = makeItem({ id: 'idx', parent: 'f' });
    useItemsStore.getState().applyBulkLoad([makeItem({ id: 'f', type: 'folder', index: 'idx', nativeCount: 1, lazyCount: 0 }), index]);
    expect(renderHook(() => usePageFolderState(index)).result.current).toMatchObject({ isIndex: true, subpageCount: 0, canConvertBack: true });
  });

  it('is false once a subpage is listed, whatever the folder counters say', () => {
    const index = makeItem({ id: 'idx', parent: 'f' });
    useItemsStore.getState().applyBulkLoad([makeItem({ id: 'f', type: 'folder', index: 'idx', nativeCount: 1, lazyCount: 0 }), index, makeItem({ id: 'sub', parent: 'f' })]);
    expect(renderHook(() => usePageFolderState(index)).result.current).toMatchObject({ subpageCount: 1, canConvertBack: false });
  });
});
