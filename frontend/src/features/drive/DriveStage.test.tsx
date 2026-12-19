/**
 * @file DriveStage.test.tsx
 * @description Tests the Drive stage's lookup of a folder this device does not sync: a folder the server does not return reads "Folder not available"; offline it reads "Not on this device" (no request, no talk of deletion) and opens once the device is back online.
 * Used by: Vitest.
 */
import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as itemsApi from '@/api/itemsApi';
import { makeItem } from '@/test-utils/items';
import { useItemsStore } from '@/stores/itemsStore';
import { useSyncStore } from '@/stores/syncStore';
import { useVisitedFoldersStore } from '@/stores/visitedFoldersStore';
import { DriveStage } from './DriveStage';

vi.mock('@/api/itemsApi', () => ({ fetchItem: vi.fn(), fetchItemsByIds: vi.fn(async () => []) }));
// The listing itself is not under test: a stub says which folder it shows.
vi.mock('@/items/children/ChildrenView', () => ({ ChildrenView: ({ containerId }: { containerId: string }) => <p>Listing {containerId}</p> }));
vi.mock('@/items/children/useViewSettings', () => ({ useViewSettings: () => ({ view: {}, update: vi.fn() }) }));
vi.mock('@/items/linked/LinkedStrip', () => ({ LinkedStrip: () => null }));

const api = vi.mocked(itemsApi);

beforeEach(() => {
  vi.clearAllMocks();
  useItemsStore.setState({ byId: {} });
  useVisitedFoldersStore.setState({ byId: {} });
  useSyncStore.setState({ isOnline: true });
});

describe('DriveStage folder lookup', () => {
  it('says a folder the server does not return is not available', async () => {
    api.fetchItem.mockResolvedValue(null);
    render(<DriveStage folderId="gone" />);
    expect(await screen.findByRole('heading', { name: 'Folder not available' })).toBeInTheDocument();
    expect(screen.getByText(/may have been deleted/)).toBeInTheDocument();
  });

  it('offline, says the folder is not on this device without asking the server, and opens it back online', async () => {
    useSyncStore.setState({ isOnline: false });
    api.fetchItem.mockResolvedValue(makeItem({ id: 'letters', type: 'folder', name: 'Letters', path: '/letters' }));
    render(<DriveStage folderId="letters" />);
    expect(screen.getByRole('heading', { name: 'Not on this device' })).toBeInTheDocument();
    expect(screen.getByText(/opens when you are back online/)).toBeInTheDocument();
    expect(screen.queryByText(/deleted|access/)).toBeNull();
    expect(api.fetchItem).not.toHaveBeenCalled();
    await act(async () => useSyncStore.setState({ isOnline: true }));
    expect(await screen.findByText('Listing letters')).toBeInTheDocument();
  });

  it('does not call a folder missing when its request fails because the connection dropped', async () => {
    api.fetchItem.mockImplementation(async () => {
      useSyncStore.setState({ isOnline: false });
      throw new TypeError('Failed to fetch');
    });
    render(<DriveStage folderId="letters" />);
    expect(await screen.findByRole('heading', { name: 'Not on this device' })).toBeInTheDocument();
    expect(screen.queryByText('Folder not available')).toBeNull();
  });
});
