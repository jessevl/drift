/**
 * @file TrashView.test.tsx
 * @description Tests the Trash: its list of deleted items, the names its buttons speak, restoring one, deleting one forever and emptying the trash (both after a confirmation), and the empty and failed states.
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as homeApi from '@/api/homeApi';
import * as itemsApi from '@/api/itemsApi';
import { useAuthStore } from '@/stores/authStore';
import { ConfirmDeleteModal } from '@/items/ConfirmDeleteModal';
import { makeItem } from '@/test-utils/items';
import { useDeleteConfirmStore } from '@/stores/deleteConfirmStore';
import { useItemsStore } from '@/stores/itemsStore';
import { useSyncStore } from '@/stores/syncStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { followFreedSpace } from '@/items/freedSpace';
import { TrashView } from './TrashView';

vi.mock('@/api/itemsApi', () => ({ purgeTrashItem: vi.fn(), emptyTrash: vi.fn(), updateItem: vi.fn() }));
vi.mock('@/items/freedSpace', () => ({ followFreedSpace: vi.fn() }));
vi.mock('@/api/homeApi', () => ({ fetchTrash: vi.fn() }));
vi.mock('@frameer/components', async (importOriginal) => ({ ...(await importOriginal<typeof import('@frameer/components')>()), toastSuccess: vi.fn(), toastError: vi.fn() }));

const api = { ...vi.mocked(itemsApi), fetchTrash: vi.mocked(homeApi).fetchTrash };
const deleted = '2026-03-10 11:00:00.000Z';
const trashed: homeApi.TrashEntry[] = [
  { item: makeItem({ id: 'a', type: 'page', name: 'Budget.dpage', deleted, size: 2048 }), deleted, location: 'Docs / Money', locationId: 'f1', deletedBy: 'u1', deletedByName: 'Mila' },
  { item: makeItem({ id: 'b', type: 'folder', name: 'Old photos', deleted, nativeCount: 1, lazyCount: 4 }), deleted, location: '', locationId: '', deletedBy: 'u2', deletedByName: 'Jelle' },
];

async function show() {
  render(
    <>
      <TrashView />
      <ConfirmDeleteModal />
    </>,
  );
  await screen.findByRole('list', { name: 'Trash' });
}

beforeEach(() => {
  for (const fn of [api.fetchTrash, api.purgeTrashItem, api.emptyTrash]) fn.mockReset();
  vi.restoreAllMocks();
  api.fetchTrash.mockResolvedValue({ entries: trashed, nextCursor: null });
  useAuthStore.setState({ user: { id: 'u2' } as never });
  useWorkspaceStore.setState({ currentWorkspaceId: 'w' });
  useDeleteConfirmStore.getState().cancel();
});

describe('TrashView', () => {
  it('lists the trashed items with what they hold and when they were deleted', async () => {
    await show();
    expect(api.fetchTrash).toHaveBeenCalledWith('w');
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Budget.dpage');
    expect(items[0]).toHaveTextContent('2.0 KB');
    expect(items[1]).toHaveTextContent('Old photos');
    expect(items[1]).toHaveTextContent('5 items');
    expect(items[1]).toHaveTextContent(/deleted /);
  });

  it('shows where each item was deleted from and who deleted it', async () => {
    await show();
    const locations = screen.getAllByTestId('trash-location').map((cell) => cell.textContent);
    expect(locations).toEqual(['Docs / Money', 'Drive']);
    expect(screen.getAllByTestId('trash-deleted-by').map((cell) => cell.textContent)).toEqual(['Mila', 'You']);
  });

  it('reads only the first page and loads the next one on request', async () => {
    api.fetchTrash.mockResolvedValueOnce({ entries: [trashed[0] as homeApi.TrashEntry], nextCursor: 'next' }).mockResolvedValueOnce({ entries: [trashed[1] as homeApi.TrashEntry], nextCursor: null });
    await show();
    expect(api.fetchTrash).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Restore Old photos' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Restore Old photos' })).toBeInTheDocument());
    expect(api.fetchTrash).toHaveBeenLastCalledWith('w', 'next');
    expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
  });

  it('loads the next page when the end of the list scrolls into view', async () => {
    let notify: (entries: Array<{ isIntersecting: boolean }>) => void = () => undefined;
    vi.stubGlobal('IntersectionObserver', class { constructor(callback: typeof notify) { notify = callback; } observe() {} disconnect() {} });
    api.fetchTrash.mockResolvedValueOnce({ entries: [trashed[0] as homeApi.TrashEntry], nextCursor: 'next' }).mockResolvedValueOnce({ entries: [trashed[1] as homeApi.TrashEntry], nextCursor: null });
    await show();
    await act(async () => notify([{ isIntersecting: true }]));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Restore Old photos' })).toBeInTheDocument());
    vi.unstubAllGlobals();
  });

  it('lists what expires soonest first, with the time left, under Leaving this week', async () => {
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().replace('T', ' ');
    const entry = (id: string, name: string, days: number): homeApi.TrashEntry => ({
      item: makeItem({ id, type: 'page', name, deleted: ago(days) }),
      deleted: ago(days),
      location: '',
      locationId: '',
      deletedBy: 'u1',
      deletedByName: 'Mila',
    });
    api.fetchTrash.mockResolvedValue({ entries: [entry('n', 'Newest.dpage', 2), entry('o', 'Oldest.dpage', 28), entry('m', 'Middle.dpage', 12)], nextCursor: null });
    await show();
    const rows = screen.getAllByRole('listitem');
    expect(rows.map((row) => row.querySelector('[data-testid="trash-expiry"]')?.textContent)).toEqual(['Gone in 2 days', '18 days left', '28 days left']);
    expect(rows[0]).toHaveTextContent('Oldest');
    expect(screen.getByText('Leaving this week')).toBeInTheDocument();
    expect(screen.getByText('Later')).toBeInTheDocument();
  });

  it('names the item in its buttons as it is read: a native extension unspoken, a file keeping its own', async () => {
    const file = { item: makeItem({ id: 'c', type: 'file', name: 'Report.pdf', deleted, size: 4096 }), deleted, location: '', locationId: '', deletedBy: 'u2', deletedByName: 'Jelle' };
    api.fetchTrash.mockResolvedValue({ entries: [...trashed, file], nextCursor: null });
    await show();
    // The row still shows Budget.dpage; its buttons say Budget.
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('Budget.dpage');
    expect(screen.getByRole('button', { name: 'Restore Budget' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete Budget forever' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Restore Report.pdf' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete Report.pdf forever' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /\.dpage/ })).toBeNull();
  });

  it('restores an item at once in the list and sends the restore', async () => {
    const restore = vi.spyOn(useItemsStore.getState(), 'restoreItem').mockResolvedValue();
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Restore Budget' }));
    await waitFor(() => expect(restore).toHaveBeenCalledWith('a', expect.objectContaining({ id: 'a' })));
    expect(screen.queryByRole('button', { name: 'Restore Budget' })).toBeNull();
  });

  it('keeps a restored item out of the list while the restore is on its way, even when the list reloads', async () => {
    vi.spyOn(useItemsStore.getState(), 'restoreItem').mockResolvedValue();
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Restore Budget' }));
    // The queue changes size: the list reloads from a server that still has the item.
    await act(async () => useSyncStore.setState({ pendingCount: 1 }));
    await waitFor(() => expect(api.fetchTrash).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('button', { name: 'Restore Budget' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Restore Old photos' })).toBeInTheDocument();
  });

  it('asks before deleting an item for good, and does nothing when cancelled', async () => {
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Delete Budget forever' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete “Budget.dpage” forever?' });
    expect(dialog).toHaveTextContent('It will be deleted for good.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(api.purgeTrashItem).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Delete Budget forever' })).toBeInTheDocument();
  });

  it('deletes the item for good after the confirmation', async () => {
    api.purgeTrashItem.mockResolvedValue();
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Delete Budget forever' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Delete “Budget.dpage” forever?' })).getByRole('button', { name: 'Delete forever' }));
    await waitFor(() => expect(api.purgeTrashItem).toHaveBeenCalledWith('a'));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Delete Budget forever' })).toBeNull());
  });

  it('asks before emptying the trash, then empties it', async () => {
    api.emptyTrash.mockResolvedValue(2);
    await show();
    fireEvent.click(screen.getByRole('button', { name: 'Empty trash' }));
    const dialog = screen.getByRole('dialog', { name: 'Empty the trash?' });
    expect(api.emptyTrash).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Empty trash' }));
    await waitFor(() => expect(api.emptyTrash).toHaveBeenCalledWith('w'));
    expect(await screen.findByTestId('trash-empty')).toBeInTheDocument();
    expect(followFreedSpace).toHaveBeenCalledWith('w');
  });

  it('says the trash is empty, and disables Empty trash', async () => {
    api.fetchTrash.mockResolvedValue({ entries: [], nextCursor: null });
    render(<TrashView />);
    expect(await screen.findByTestId('trash-empty')).toHaveTextContent(/trash is empty/);
    expect(screen.getByRole('button', { name: 'Empty trash' })).toBeDisabled();
  });

  it('says so when the trash cannot be loaded', async () => {
    api.fetchTrash.mockRejectedValue(new Error('offline'));
    render(<TrashView />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not load the trash/);
  });
});
