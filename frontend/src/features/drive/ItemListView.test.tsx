/**
 * @file ItemListView.test.tsx
 * @description Tests the Recent and Starred views: the rows with their folder and time, the empty and failed states, an unstarred item leaving the Starred list at once, and the row menu.
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';

vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ history: { push: vi.fn() } }) }));
vi.mock('@/api/homeApi', () => ({ fetchMeList: vi.fn() }));

const homeApi = await import('@/api/homeApi');
const { ItemListView } = await import('./ItemListView');
const { useItemMenuStore } = await import('@/stores/itemMenuStore');
const { useItemStateStore } = await import('@/stores/itemStateStore');
const { useWorkspaceStore } = await import('@/stores/workspaceStore');

const rows = [
  { item: makeItem({ id: 'a', type: 'page', name: 'Budget.dpage' }), lastOpened: '2026-03-10 11:00:00.000Z', location: 'Docs / Money' },
  { item: makeItem({ id: 'b', type: 'file', name: 'Floor plan v3.pdf', mime: 'application/pdf' }), lastOpened: '2026-03-09 11:00:00.000Z', location: '' },
];

beforeEach(() => {
  vi.mocked(homeApi.fetchMeList).mockReset();
  vi.mocked(homeApi.fetchMeList).mockResolvedValue(rows);
  useWorkspaceStore.setState({ currentWorkspaceId: 'w' });
  useItemStateStore.setState({ byItem: {} });
  useItemMenuStore.getState().close();
});

describe('ItemListView', () => {
  it('lists the recent items with their folder, each a link to the item', async () => {
    render(<ItemListView list="recent" />);
    const list = await screen.findByRole('list', { name: 'Recent' });
    expect(homeApi.fetchMeList).toHaveBeenCalledWith('recent', 'w');
    const items = list.querySelectorAll('li');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Budget.dpage');
    expect(items[0]?.querySelector('a')).toHaveAttribute('href', '/i/a');
    expect(screen.getAllByTestId('row-location').map((cell) => cell.textContent)).toEqual(['Docs / Money', 'Drive']);
  });

  it('keeps visited folders out of Recent until the Folders chip is on', async () => {
    vi.mocked(homeApi.fetchMeList).mockResolvedValue([{ item: makeItem({ id: 'f', type: 'folder', name: 'Studio Noord' }), lastOpened: '2026-03-11 11:00:00.000Z', location: '' }, ...rows]);
    render(<ItemListView list="recent" />);
    const list = await screen.findByRole('list', { name: 'Recent' });
    expect(list.querySelectorAll('li')).toHaveLength(2);
    expect(screen.queryByText('Studio Noord')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /folders/i }));
    expect(screen.getByText('Studio Noord')).toBeInTheDocument();
  });

  it('opens the shared item menu from the … button and from a right click', async () => {
    render(<ItemListView list="recent" />);
    await screen.findByRole('list', { name: 'Recent' });
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Budget.dpage' }));
    expect(useItemMenuStore.getState().overlay).toMatchObject({ kind: 'menu' });
    useItemMenuStore.getState().close();
    fireEvent.contextMenu(screen.getByText('Floor plan v3').closest('li') as HTMLElement);
    expect(useItemMenuStore.getState().overlay?.items[0]?.id).toBe('b');
  });

  it('takes an item out of Starred the moment it is unstarred', async () => {
    useItemStateStore.setState({ byItem: { a: { item: 'a', starred: true }, b: { item: 'b', starred: true } } });
    render(<ItemListView list="starred" />);
    const list = await screen.findByRole('list', { name: 'Starred' });
    expect(list.querySelectorAll('li')).toHaveLength(2);
    act(() => useItemStateStore.setState({ byItem: { a: { item: 'a', starred: false }, b: { item: 'b', starred: true } } }));
    await waitFor(() => expect(list.querySelectorAll('li')).toHaveLength(1));
    expect(list).toHaveTextContent('Floor plan v3');
  });

  it('lists starred documents first and the photo favourites below, five at first', async () => {
    const photos = Array.from({ length: 7 }, (_, i) => ({ item: makeItem({ id: `p${i}`, type: 'file', name: `IMG ${i}.jpg`, mime: 'image/jpeg' }), lastOpened: '', location: 'Photos' }));
    vi.mocked(homeApi.fetchMeList).mockResolvedValue([...photos, ...rows]);
    render(<ItemListView list="starred" />);
    const docs = await screen.findByRole('list', { name: 'Starred' });
    expect(docs.querySelectorAll('li')).toHaveLength(2);
    const strip = screen.getByRole('list', { name: 'Starred photos and videos' });
    expect(strip.querySelectorAll('li')).toHaveLength(5);
    fireEvent.click(screen.getByRole('button', { name: 'Show all 7' }));
    expect(strip.querySelectorAll('li')).toHaveLength(7);
  });

  it('keeps the Modified cell on one line, with the whole text as its tooltip', async () => {
    const { usePeopleStore } = await import('@/stores/peopleStore');
    usePeopleStore.setState({ names: { ines: 'Ines de Vries' } });
    const updated = new Date(Date.now() - 8 * 60_000).toISOString();
    vi.mocked(homeApi.fetchMeList).mockResolvedValue([{ item: makeItem({ id: 'c', type: 'file', name: 'Quote.pdf', updated, lastEditedBy: 'ines' }), lastOpened: updated, location: '' }]);
    render(<ItemListView list="starred" />);
    const cell = await screen.findByTestId('row-modified');
    expect(cell).toHaveTextContent('Ines de Vries · 8 minutes ago');
    expect(cell).toHaveAttribute('title', 'Ines de Vries · 8 minutes ago');
    expect(cell).toHaveClass('truncate', 'whitespace-nowrap');
  });

  it('says what an empty list is for, and when it cannot load', async () => {
    vi.mocked(homeApi.fetchMeList).mockResolvedValue([]);
    const { unmount } = render(<ItemListView list="starred" />);
    expect(await screen.findByTestId('list-empty')).toHaveTextContent(/No starred items/);
    unmount();

    vi.mocked(homeApi.fetchMeList).mockRejectedValue(new Error('offline'));
    render(<ItemListView list="recent" />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not load/);
  });
});
