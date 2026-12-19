import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/api/itemStateApi', () => ({
  fetchItemStates: vi.fn(),
  saveOpened: vi.fn(),
  saveItemState: vi.fn(),
}));

import { saveItemState } from '@/api/itemStateApi';
import { useItemStateStore } from './itemStateStore';
import { usePhotoFavoritesStore } from './photoFavoritesStore';

describe('favoriting a photo moves the Favorites count at once', () => {
  beforeEach(() => {
    useItemStateStore.setState({ byItem: {} });
    usePhotoFavoritesStore.setState({ seq: 0, shift: 0 });
    vi.mocked(saveItemState).mockReset();
  });

  it('adds one when a star is set and takes it back when the save fails', async () => {
    let fail = false;
    vi.mocked(saveItemState).mockImplementation(() => (fail ? Promise.reject(new Error('x')) : Promise.resolve({ item: 'p1', starred: true })));
    await useItemStateStore.getState().setFlag('p1', 'starred', true);
    expect(usePhotoFavoritesStore.getState()).toMatchObject({ seq: 1, shift: 1 });
    fail = true;
    await useItemStateStore.getState().setFlag('p2', 'starred', true);
    expect(usePhotoFavoritesStore.getState()).toMatchObject({ seq: 3, shift: -1 });
  });

  it('removes one when a star is cleared, and nothing when it did not change', async () => {
    vi.mocked(saveItemState).mockResolvedValue({ item: 'p1', starred: false });
    useItemStateStore.setState({ byItem: { p1: { item: 'p1', starred: true } } });
    await useItemStateStore.getState().setFlag('p1', 'starred', false);
    expect(usePhotoFavoritesStore.getState()).toMatchObject({ seq: 1, shift: -1 });
    await useItemStateStore.getState().setFlag('p1', 'starred', false);
    expect(usePhotoFavoritesStore.getState().seq).toBe(1);
  });
});
