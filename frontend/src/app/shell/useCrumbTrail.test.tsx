/**
 * @file useCrumbTrail.test.tsx
 * @description Tests the bar's trail for a folder this device does not sync and could not fetch (offline): it is named from the row of the listing it was opened from, not "Folder".
 * Used by: Vitest.
 */
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { useDriveStore } from '@/stores/driveStore';
import { useItemsStore } from '@/stores/itemsStore';
import { useVisitedFoldersStore } from '@/stores/visitedFoldersStore';
import { useCrumbTrail } from './useCrumbTrail';

const location = vi.hoisted(() => ({ pathname: '/drive/f/rc' }));
vi.mock('@tanstack/react-router', () => ({ useLocation: () => location, useSearch: () => ({}) }));

const household = makeItem({ id: 'hh', type: 'folder', name: 'Household', parent: '', path: '/' });
const receipts = makeItem({ id: 'rc', type: 'folder', name: 'Receipts', parent: 'hh', path: '/hh/', lazyCount: 4 });

beforeEach(() => {
  useItemsStore.getState().applyBulkLoad([household]);
  useVisitedFoldersStore.getState().reset();
  useDriveStore.getState().reset();
});

describe('useCrumbTrail', () => {
  it('names an unsynced folder from the listing row it was opened from', () => {
    useDriveStore.setState({ listings: { 'hh|name|asc': { rows: [receipts], cursor: null, status: 'done', generation: 1 } } });
    const { result } = renderHook(() => useCrumbTrail());
    expect(result.current.trail.map((crumb) => crumb.label)).toEqual(['Drive', 'Household', 'Receipts']);
    expect(result.current.snapshot.byId.rc?.name).toBe('Receipts');
  });

  it('still says "Folder" when nothing on the device knows it', () => {
    const { result } = renderHook(() => useCrumbTrail());
    expect(result.current.trail.map((crumb) => crumb.label)).toEqual(['Drive', 'Folder']);
  });
});
