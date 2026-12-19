/**
 * @file useRecordOpenedPlace.test.ts
 * @description Opening a folder makes it a recent place on this device; an open file or page, a system folder and the drive root do not.
 * Used by: Vitest.
 */
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildTree } from '@/test-utils/items';
import { useItemsStore } from '@/stores/itemsStore';
import { placesOfWorkspace, useRecentPlacesStore } from '@/stores/recentPlacesStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { useRecordOpenedPlace } from './useRecordOpenedPlace';

const tree = buildTree({
  Recipes: { type: 'folder', children: { Soup: {} } },
  Pages: { type: 'folder', fields: { system: 'pages' } },
});

beforeEach(() => {
  useItemsStore.getState().applyBulkLoad(tree);
  useWorkspaceStore.setState({ currentWorkspaceId: 'w' });
  useRecentPlacesStore.setState({ byWorkspace: {} });
});

const opened = () => placesOfWorkspace(useRecentPlacesStore.getState(), 'w').opened;

describe('useRecordOpenedPlace', () => {
  it('records a folder opened in the drive or as an item', () => {
    const { rerender } = renderHook(({ path }) => useRecordOpenedPlace(path), { initialProps: { path: '/drive/f/Recipes' } });
    expect(opened()).toEqual(['Recipes']);
    rerender({ path: '/i/Soup' });
    rerender({ path: '/drive/f/Pages' });
    rerender({ path: '/drive' });
    expect(opened()).toEqual(['Recipes']);
  });
});
