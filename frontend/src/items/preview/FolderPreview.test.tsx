/**
 * @file FolderPreview.test.tsx
 * @description Tests Quick Look's folder preview: the count, size and who changed it when, the newest photos of the folder (asked once per folder), and Open.
 * Used by: Vitest.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as listingApi from '@/api/listingApi';
import { makeItem } from '@/test-utils/items';
import { usePeopleStore } from '@/stores/peopleStore';
import { FolderPreview } from './FolderPreview';

const push = vi.fn();
vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ history: { push } }) }));
vi.mock('@/api/listingApi', () => ({ fetchListing: vi.fn() }));
vi.mock('@/items/children/useThumbUrl', () => ({ useThumbUrl: (item: { id: string }) => `/thumb/${item.id}` }));

const fetchListing = vi.mocked(listingApi.fetchListing);
const photos = ['p1', 'p2', 'p3'].map((id) => makeItem({ id, type: 'file', name: `${id}.jpg`, mime: 'image/jpeg' }));

beforeEach(() => {
  push.mockReset();
  fetchListing.mockReset();
  usePeopleStore.setState({ names: { ines: 'Ines de Vries' } });
});

describe('FolderPreview', () => {
  it('says how many items, how big, who changed it when, and shows its newest photos', async () => {
    fetchListing.mockResolvedValue({ notModified: false, etag: 'e', items: photos, nextCursor: null });
    const updated = new Date(Date.now() - 3 * 60_000).toISOString();
    render(<FolderPreview item={makeItem({ id: 'trip', type: 'folder', name: 'Trip', nativeCount: 2, lazyCount: 10, size: 4_500_000, updated, lastEditedBy: 'ines' })} />);
    expect(screen.getByTestId('folder-preview')).toHaveTextContent('Folder · 12 items · 4.3 MB');
    expect(screen.getByText('Modified Ines de Vries · 3 minutes ago')).toBeInTheDocument();
    const list = await screen.findByRole('list', { name: 'Photos in Trip' });
    expect(list.querySelectorAll('img')).toHaveLength(3);
    expect(fetchListing).toHaveBeenCalledWith(expect.objectContaining({ folder: 'trip', limit: 6, filters: { kinds: ['image'] } }));
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(push).toHaveBeenCalledWith('/drive/f/trip');
  });

  it('shows no photo strip for a folder without photos, and asks once per folder', async () => {
    fetchListing.mockResolvedValue({ notModified: false, etag: 'e', items: [], nextCursor: null });
    const folder = makeItem({ id: 'letters', type: 'folder', name: 'Letters' });
    const { unmount } = render(<FolderPreview item={folder} />);
    await vi.waitFor(() => expect(fetchListing).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('list')).toBeNull();
    unmount();
    render(<FolderPreview item={folder} />);
    expect(fetchListing).toHaveBeenCalledTimes(1);
  });
});
