/**
 * @file DestinationPicker.test.tsx
 * @description Tests the destination picker: the tree of folders (the root's drawn at once from what was kept), folders that cannot take the items being disabled, choosing and confirming Move to and Copy to as one request, opening unsynced folders from the server, searching for folders, starting fresh each time it opens, the recent places on top (not the one the items are in), remembered when used, and the keyboard: the search field has the focus and Enter moves to the first folder found that fits; an Enter before the results are in is held until they arrive, and dropped by more typing or Escape.
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as itemsApi from '@/api/itemsApi';
import * as searchApi from '@/api/searchApi';
import { must } from '@/test-utils/dom';
import { buildTree, makeItem } from '@/test-utils/items';
import { useDestinationPickerStore } from '@/stores/destinationPickerStore';
import { useItemsStore } from '@/stores/itemsStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { placesOfWorkspace, useRecentPlacesStore } from '@/stores/recentPlacesStore';
import { DestinationPicker } from './DestinationPicker';
import { forgetFolders, loadFolders } from './pickerFolders';

vi.mock('@/api/itemsApi', () => ({ fetchChildren: vi.fn() }));
vi.mock('@/api/searchApi', () => ({ searchItemNames: vi.fn() }));
vi.mock('@frameer/components', async (importOriginal) => ({ ...(await importOriginal<typeof import('@frameer/components')>()), toastSuccess: vi.fn(), toastError: vi.fn() }));

const fetchChildren = vi.mocked(itemsApi.fetchChildren);
const searchItemNames = vi.mocked(searchApi.searchItemNames);

const tree = buildTree({
  Kitchen: { children: { Recipes: { children: { Soups: { type: 'folder' } } } } },
  Garage: { type: 'folder', fields: { lazyCount: 3 } },
  Notes: { type: 'folder' },
});
const byName = (name: string) => must(tree, (item) => item.id === name);

let move: ReturnType<typeof vi.spyOn>;
let copy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  fetchChildren.mockReset();
  forgetFolders();
  fetchChildren.mockResolvedValue({ items: [], nextCursor: null });
  searchItemNames.mockReset();
  useItemsStore.getState().applyBulkLoad(tree);
  useWorkspaceStore.setState({ currentWorkspaceId: 'w' });
  useDestinationPickerStore.getState().close();
  useRecentPlacesStore.setState({ byWorkspace: {} });
  move = vi.spyOn(useItemsStore.getState(), 'moveItems').mockResolvedValue();
  copy = vi.spyOn(useItemsStore.getState(), 'copyItems').mockResolvedValue({ opId: 'op', tempIds: [] });
});

/** Opens the picker and lets the server lookups it starts settle. */
async function open(mode: 'move' | 'copy', ...names: string[]) {
  await act(async () => useDestinationPickerStore.getState().request(mode, names.map(byName)));
}

const dialog = () => screen.getByRole('dialog');

describe('DestinationPicker', () => {
  it('renders nothing until it is asked to open', async () => {
    render(<DestinationPicker />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('names the operation and the items', async () => {
    render(<DestinationPicker />);
    await open('move', 'Soups');
    expect(dialog()).toHaveAccessibleName('Move “Soups” to…');
    act(() => useDestinationPickerStore.getState().close());
    await open('copy', 'Soups', 'Notes');
    expect(dialog()).toHaveAccessibleName('Copy 2 items to…');
    act(() => useDestinationPickerStore.getState().close());
    // A page is named as the app shows it: no native extension.
    await act(async () => useDestinationPickerStore.getState().request('move', [makeItem({ id: 'pg', type: 'page', name: 'Pancakes.dpage', parent: 'Notes' })]));
    expect(dialog()).toHaveAccessibleName('Move “Pancakes” to…');
  });

  it('shows the drive and its folders, opening the ones that hold folders', async () => {
    render(<DestinationPicker />);
    await open('move', 'Notes');
    const list = within(screen.getByRole('list', { name: 'Folders' }));
    expect(list.getByRole('button', { name: 'Drive' })).toBeInTheDocument();
    expect(list.getByRole('button', { name: 'Kitchen' })).toBeInTheDocument();
    expect(list.queryByRole('button', { name: 'Recipes' })).toBeNull();
    fireEvent.click(list.getByRole('button', { name: 'Expand Kitchen' }));
    expect(list.getByRole('button', { name: 'Recipes' })).toBeInTheDocument();
    fireEvent.click(list.getByRole('button', { name: 'Expand Recipes' }));
    expect(list.getByRole('button', { name: 'Soups' })).toBeInTheDocument();
  });

  it('moves the items to the chosen folder in one request', async () => {
    render(<DestinationPicker />);
    await open('move', 'Notes', 'Garage');
    const submit = () => screen.getByRole('button', { name: /^Move to|^Move here/ });
    expect(submit()).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Kitchen' }));
    expect(submit()).toBeEnabled();
    expect(submit()).toHaveAccessibleName('Move to Kitchen');
    fireEvent.click(submit());
    await vi.waitFor(() => expect(move).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(move).toHaveBeenCalledWith(['Notes', 'Garage'], 'Kitchen'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('copies to the chosen folder', async () => {
    render(<DestinationPicker />);
    await open('copy', 'Notes');
    fireEvent.click(screen.getByRole('button', { name: 'Garage' }));
    fireEvent.click(screen.getByRole('button', { name: 'Copy to Garage' }));
    expect(copy).toHaveBeenCalledWith(['Notes'], 'Garage', expect.anything(), expect.anything());
  });

  it('moves to the workspace root', async () => {
    render(<DestinationPicker />);
    await open('move', 'Soups');
    fireEvent.click(screen.getByRole('button', { name: 'Drive' }));
    fireEvent.click(screen.getByRole('button', { name: 'Move to Drive' }));
    await vi.waitFor(() => expect(move).toHaveBeenCalledWith(['Soups'], 'root'));
  });

  it('disables the folders the items cannot go into', async () => {
    render(<DestinationPicker />);
    await open('move', 'Kitchen');
    // The folder itself, and the folder the items are already in (the root).
    expect(screen.getByRole('button', { name: 'Kitchen' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Drive' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Garage' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Expand Kitchen' }));
    // Its own subfolders.
    expect(screen.getByRole('button', { name: 'Recipes' })).toBeDisabled();
  });

  it('allows a copy into the folder the items are already in', async () => {
    render(<DestinationPicker />);
    await open('copy', 'Notes');
    expect(screen.getByRole('button', { name: 'Drive' })).toBeEnabled();
  });

  it('loads the subfolders of an unsynced folder when it is opened', async () => {
    const shelf = makeItem({ id: 'Shelf', type: 'folder', name: 'Shelf', parent: 'Garage', path: '/Garage/' });
    fetchChildren.mockImplementation(async (folder) => ({ items: folder === 'Garage' ? [shelf] : [], nextCursor: null }));
    render(<DestinationPicker />);
    await open('move', 'Notes');
    fireEvent.click(screen.getByRole('button', { name: 'Expand Garage' }));
    expect(await screen.findByRole('button', { name: 'Shelf' })).toBeInTheDocument();
    expect(fetchChildren).toHaveBeenCalledWith('Garage', 'w', { types: ['folder'], limit: 500 });
  });

  it('searches folders anywhere and lets the user choose a result', async () => {
    searchItemNames.mockResolvedValue([{ id: 'Soups', name: 'Soups', type: 'folder', parent: 'Recipes', path: '/Kitchen/Recipes/', icon: '', color: '', match: 'name' }]);
    render(<DestinationPicker />);
    await open('move', 'Notes');
    fireEvent.change(screen.getByRole('textbox', { name: 'Search folders' }), { target: { value: 'soup' } });
    const result = await within(screen.getByRole('list', { name: 'Folders' })).findByRole('button', { name: /Soups/ });
    expect(searchItemNames).toHaveBeenCalledWith('w', 'soup', 20, ['folder']);
    fireEvent.click(result);
    fireEvent.click(screen.getByRole('button', { name: 'Move to Soups' }));
    await vi.waitFor(() => expect(move).toHaveBeenCalledWith(['Notes'], 'Soups'));
  });

  it('says so when a search finds nothing', async () => {
    searchItemNames.mockResolvedValue([]);
    render(<DestinationPicker />);
    await open('move', 'Notes');
    fireEvent.change(screen.getByRole('textbox', { name: 'Search folders' }), { target: { value: 'zzz' } });
    expect(await screen.findByText(/No folder matches/)).toBeInTheDocument();
  });

  it('starts from the top with nothing chosen each time it opens', async () => {
    render(<DestinationPicker />);
    await open('move', 'Notes');
    fireEvent.click(screen.getByRole('button', { name: 'Expand Kitchen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Kitchen' }));
    act(() => useDestinationPickerStore.getState().close());
    await open('move', 'Notes');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Recipes' })).toBeNull());
    expect(screen.getByRole('button', { name: /^Move here/ })).toBeDisabled();
  });

  it('closes without doing anything on Cancel', async () => {
    render(<DestinationPicker />);
    await open('move', 'Notes');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(move).not.toHaveBeenCalled();
  });

  it('offers recent places first, not the folder the items are in, and remembers the one used', async () => {
    useRecentPlacesStore.getState().recordUse('w', 'Notes');
    useRecentPlacesStore.getState().recordOpen('w', 'Recipes');
    render(<DestinationPicker />);
    await open('move', 'Soups');
    const list = within(screen.getByRole('list', { name: 'Folders' }));
    expect(list.getByText('Recent')).toBeInTheDocument();
    // Soups is in Recipes already.
    expect(list.queryByRole('button', { name: /^Recipes/ })).toBeNull();
    fireEvent.click(list.getAllByRole('button', { name: /^Notes/ })[0] as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: 'Move to Notes' }));
    await vi.waitFor(() => expect(move).toHaveBeenCalledWith(['Soups'], 'Notes'));
    act(() => useDestinationPickerStore.getState().close());
    await open('move', 'Garage');
    expect(within(screen.getByRole('list', { name: 'Folders' })).getAllByRole('button', { name: /^Recipes/ })).toHaveLength(1);
    expect(placesOfWorkspace(useRecentPlacesStore.getState(), 'w').used[0]).toBe('Notes');
  });

  it('draws the root folders kept from the menu at once, before the server answers again', async () => {
    const archive = makeItem({ id: 'Archive', type: 'folder', name: 'Archive', parent: '' });
    fetchChildren.mockResolvedValueOnce({ items: [archive], nextCursor: null });
    await loadFolders('w', '');
    fetchChildren.mockReturnValue(new Promise(() => undefined));
    render(<DestinationPicker />);
    act(() => useDestinationPickerStore.getState().request('move', [byName('Notes')]));
    expect(within(screen.getByRole('list', { name: 'Folders' })).getByRole('button', { name: 'Archive' })).toBeInTheDocument();
  });

  it('has the focus in the search field, and Enter moves to the first folder found that can take the items', async () => {
    searchItemNames.mockResolvedValue([
      { id: 'Notes', name: 'Notes', type: 'folder', parent: '', path: '/', icon: '', color: '', match: 'name' },
      { id: 'Soups', name: 'Soups', type: 'folder', parent: 'Recipes', path: '/Kitchen/Recipes/', icon: '', color: '', match: 'name' },
    ]);
    render(<DestinationPicker />);
    await open('move', 'Notes');
    const field = screen.getByRole('textbox', { name: 'Search folders' });
    expect(field).toHaveFocus();
    fireEvent.change(field, { target: { value: 'o' } });
    // Notes cannot go into itself; Soups is the first that fits.
    expect(await screen.findByRole('button', { name: 'Move to Soups' })).toBeEnabled();
    fireEvent.keyDown(field, { key: 'Enter' });
    await vi.waitFor(() => expect(move).toHaveBeenCalledWith(['Notes'], 'Soups'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  describe('an Enter before the results are in', () => {
    const soups = { id: 'Soups', name: 'Soups', type: 'folder' as const, parent: 'Recipes', path: '/Kitchen/Recipes/', icon: '', color: '', match: 'name' as const };
    /** A search that answers only when the test says so, as a slow server or a throttled machine does. */
    function slowSearch() {
      let answer: (hits: (typeof soups)[]) => void = () => undefined;
      searchItemNames.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
      return (hits: (typeof soups)[]) => act(async () => answer(hits));
    }
    async function typeAndEnter(text: string) {
      render(<DestinationPicker />);
      await open('move', 'Notes');
      const field = screen.getByRole('textbox', { name: 'Search folders' });
      fireEvent.change(field, { target: { value: text } });
      // Past the search's 150 ms pause, so the question is out and its answer is what is awaited.
      await act(async () => new Promise((resolve) => setTimeout(resolve, 200)));
      fireEvent.keyDown(field, { key: 'Enter' });
      return field;
    }

    it('is held, and moves once the results arrive', async () => {
      const answer = slowSearch();
      await typeAndEnter('Sou');
      expect(move).not.toHaveBeenCalled();
      expect(dialog()).toBeInTheDocument();
      await answer([soups]);
      await vi.waitFor(() => expect(move).toHaveBeenCalledWith(['Notes'], 'Soups'));
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('is dropped when the results hold no folder that can take the items', async () => {
      const answer = slowSearch();
      await typeAndEnter('Not');
      await answer([{ ...soups, id: 'Notes', name: 'Notes', path: '/' }]);
      expect(move).not.toHaveBeenCalled();
      expect(dialog()).toBeInTheDocument();
      // Nor does it wait for a later search.
      const field = screen.getByRole('textbox', { name: 'Search folders' });
      fireEvent.change(field, { target: { value: 'Sou' } });
      await act(async () => new Promise((resolve) => setTimeout(resolve, 200)));
      await answer([soups]);
      expect(await screen.findByRole('button', { name: 'Move to Soups' })).toBeEnabled();
      expect(move).not.toHaveBeenCalled();
    });

    it('is dropped when more is typed before the results arrive', async () => {
      const answer = slowSearch();
      const field = await typeAndEnter('So');
      fireEvent.change(field, { target: { value: 'Sou' } });
      await act(async () => new Promise((resolve) => setTimeout(resolve, 200)));
      await answer([soups]);
      expect(await screen.findByRole('button', { name: 'Move to Soups' })).toBeEnabled();
      expect(move).not.toHaveBeenCalled();
      expect(useDestinationPickerStore.getState().heldEnter).toBe(false);
    });

    it('is dropped by Escape', async () => {
      const answer = slowSearch();
      const field = await typeAndEnter('Sou');
      fireEvent.keyDown(field, { key: 'Escape' });
      await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(useDestinationPickerStore.getState().heldEnter).toBe(false);
      await answer([soups]);
      expect(move).not.toHaveBeenCalled();
    });
  });
});
