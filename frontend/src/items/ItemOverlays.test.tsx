/**
 * @file ItemOverlays.test.tsx
 * @description Tests the overlays the item actions open: the context menu (the same actions, running on the right items, closing on Escape and on a click outside), the tag picker and the color picker acting on every item, and the confirmation for deleting for good.
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nth } from '@/test-utils/dom';
import { makeItem } from '@/test-utils/items';
import { useDeleteConfirmStore } from '@/stores/deleteConfirmStore';
import { useDestinationPickerStore } from '@/stores/destinationPickerStore';
import { useItemMenuStore } from '@/stores/itemMenuStore';
import { useItemsStore } from '@/stores/itemsStore';
import { useItemStateStore } from '@/stores/itemStateStore';
import { useNavigationStore } from '@/stores/navigationStore';
import { useRenameStore } from '@/stores/renameStore';
import { useSelectionStore } from '@/stores/selectionStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { loadFolders } from './pickerFolders';
import { ItemOverlays } from './ItemOverlays';

// The picker is a lazy chunk: loading it here, once, means the test below waits for a render and not for a module fetch
// (a cold fetch took longer than findBy's 1 s under a full-suite load).
await import('./DestinationPicker');

const push = vi.fn();
vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ history: { push } }) }));
vi.mock('./pickerFolders', () => ({ loadFolders: vi.fn(async () => []), keptFolders: () => undefined }));
vi.mock('@/api/peopleApi', () => ({ fetchPeople: async () => [] }));
vi.mock('@frameer/components', async (importOriginal) => ({ ...(await importOriginal<typeof import('@frameer/components')>()), toastSuccess: vi.fn(), toastError: vi.fn() }));

const page = makeItem({ id: 'pg', type: 'page', name: 'Budget.dpage', tags: ['work'] });
const folder = makeItem({ id: 'fo', type: 'folder', name: 'Kitchen', color: '#3b82f6' });
const file = makeItem({ id: 'fi', type: 'file', name: 'scan.pdf' });

function openMenu(items = [page]) {
  act(() => useItemMenuStore.getState().open('menu', items, { x: 20, y: 30 }));
}

beforeEach(() => {
  push.mockReset();
  vi.restoreAllMocks();
  useItemsStore.getState().applyBulkLoad([page, folder]);
  useItemMenuStore.getState().close();
  useDestinationPickerStore.getState().close();
  useDeleteConfirmStore.getState().cancel();
  useRenameStore.getState().stop();
  useSelectionStore.getState().clearSelection();
  useItemStateStore.getState().reset();
});

describe('the item menu', () => {
  it('opens as a menu named for the item, with the actions as menu items', () => {
    render(<ItemOverlays />);
    expect(screen.queryByRole('menu')).toBeNull();
    openMenu();
    expect(screen.getByRole('menu', { name: 'Actions for Budget' })).toBeInTheDocument();
    for (const label of ['Open', 'Rename', 'Move to…', 'Make a copy', 'Star', 'Tag…', 'Copy link', 'Versions', 'Icon and color…', 'Download', 'More', 'Info', 'Move to Trash']) {
      expect(screen.getByRole('menuitem', { name: new RegExp(`^${label}(F2|Del)?$`) }), label).toBeInTheDocument();
    }
    // Shortcuts are shown beside the actions that have one.
    expect(screen.getByRole('menuitem', { name: /^Rename/ })).toHaveTextContent('F2');
  });

  it('keeps the extension in the header only when opened from a Drive view', () => {
    render(<ItemOverlays />);
    act(() => useItemMenuStore.getState().open('menu', [page], { x: 20, y: 30 }, { names: 'drive' }));
    expect(screen.getByRole('menu', { name: 'Actions for Budget.dpage' })).toBeInTheDocument();
  });

  it('keeps the long tail behind More, which swaps the list and comes back', () => {
    render(<ItemOverlays />);
    openMenu();
    expect(screen.queryByRole('menuitem', { name: 'Compress to zip' })).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: 'More' }));
    expect(screen.getByRole('menuitem', { name: 'Compress to zip' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /^Rename/ })).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: 'More' }));
    expect(screen.getByRole('menuitem', { name: /^Rename/ })).toBeInTheDocument();
  });

  it('names a selection by its size and offers the actions that fit all of it', () => {
    render(<ItemOverlays />);
    openMenu([page, file]);
    expect(screen.getByRole('menu', { name: 'Actions for 2 items' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /^Open$/ })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /Rename/ })).toBeNull();
  });

  it('runs an action and closes', () => {
    render(<ItemOverlays />);
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open' }));
    expect(push).toHaveBeenCalledWith('/i/pg');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('starts an inline rename', () => {
    render(<ItemOverlays />);
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: /^Rename/ }));
    expect(useRenameStore.getState().renamingId).toBe('pg');
  });

  it('opens the destination picker for Move to and Copy to', async () => {
    render(<ItemOverlays />);
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'More' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy to…' }));
    expect(useDestinationPickerStore.getState()).toMatchObject({ open: true, mode: 'copy' });
    // The picker loads on first use.
    expect(await screen.findByRole('dialog', { name: /Copy/ })).toBeInTheDocument();
  });

  it('loads the root folders for Move to as the menu opens', () => {
    useWorkspaceStore.setState({ currentWorkspaceId: 'w' });
    vi.mocked(loadFolders).mockClear();
    render(<ItemOverlays />);
    openMenu();
    expect(loadFolders).toHaveBeenCalledWith('w', '');
  });

  it('opens the info pane of the side panel', () => {
    render(<ItemOverlays />);
    openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Info' }));
    expect(useNavigationStore.getState()).toMatchObject({ sidePanelOpen: true });
    expect(useSelectionStore.getState().getSelected().map((r) => r.id)).toEqual(['pg']);
  });

  it('turns into the Star toggle that matches the user’s state', () => {
    useItemStateStore.setState({ byItem: { pg: { item: 'pg', starred: true } } });
    render(<ItemOverlays />);
    openMenu();
    expect(screen.getByRole('menuitem', { name: 'Unstar' })).toBeInTheDocument();
  });

  it('moves between entries with the arrow keys', () => {
    render(<ItemOverlays />);
    openMenu();
    const items = screen.getAllByRole('menuitem');
    expect(items[0]).toHaveFocus();
    fireEvent.keyDown(nth(items, 0), { key: 'ArrowDown' });
    expect(items[1]).toHaveFocus();
    fireEvent.keyDown(nth(items, 1), { key: 'ArrowUp' });
    fireEvent.keyDown(nth(items, 0), { key: 'ArrowUp' });
    expect(items.at(-1)).toHaveFocus();
  });

  it('closes on Escape and on a click outside', () => {
    render(<ItemOverlays />);
    openMenu();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    openMenu();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('shows the live item: starring changes the entry without reopening', () => {
    render(<ItemOverlays />);
    openMenu();
    expect(screen.getByRole('menuitem', { name: 'Star' })).toBeInTheDocument();
    act(() => useItemStateStore.setState({ byItem: { pg: { item: 'pg', starred: true } } }));
    expect(screen.getByRole('menuitem', { name: 'Unstar' })).toBeInTheDocument();
  });
});

describe('the tag picker', () => {
  it('shows the tags of the items and the workspace, with a mixed state for a tag only some items have', () => {
    useItemsStore.getState().applyBulkLoad([page, makeItem({ id: 'p2', type: 'page', tags: ['money'] })]);
    render(<ItemOverlays />);
    act(() => useItemMenuStore.getState().open('tag', [page, makeItem({ id: 'p2', type: 'page', tags: ['money'] })], { x: 0, y: 0 }));
    const list = within(screen.getByRole('list', { name: 'Tags' }));
    expect(list.getByRole('button', { name: 'work' })).toHaveAttribute('aria-pressed', 'mixed');
    expect(list.getByRole('button', { name: 'money' })).toHaveAttribute('aria-pressed', 'mixed');
  });

  it('adds a typed tag to every item and offers to create it', async () => {
    const update = vi.spyOn(useItemsStore.getState(), 'updateItem').mockResolvedValue();
    const other = makeItem({ id: 'p2', type: 'page', tags: null });
    useItemsStore.getState().applyBulkLoad([page, other]);
    render(<ItemOverlays />);
    act(() => useItemMenuStore.getState().open('tag', [page, other], { x: 0, y: 0 }));
    const input = screen.getByRole('textbox', { name: 'Tag name' });
    fireEvent.change(input, { target: { value: 'urgent' } });
    expect(screen.getByRole('button', { name: /Create “urgent”/ })).toBeInTheDocument();
    fireEvent.keyDown(input, { key: 'Enter' });
    await vi.waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    expect(update).toHaveBeenCalledWith('pg', { tags: ['work', 'urgent'] });
    expect(update).toHaveBeenCalledWith('p2', { tags: ['urgent'] });
    expect(input).toHaveValue('');
  });

  it('removes a tag every item has when it is clicked', () => {
    const update = vi.spyOn(useItemsStore.getState(), 'updateItem').mockResolvedValue();
    render(<ItemOverlays />);
    act(() => useItemMenuStore.getState().open('tag', [page], { x: 0, y: 0 }));
    const work = screen.getByRole('button', { name: 'work' });
    expect(work).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(work);
    expect(update).toHaveBeenCalledWith('pg', { tags: [] });
  });

  it('adds an existing tag to the items that lack it when a mixed tag is clicked', async () => {
    const update = vi.spyOn(useItemsStore.getState(), 'updateItem').mockResolvedValue();
    const other = makeItem({ id: 'p2', type: 'page', tags: null });
    useItemsStore.getState().applyBulkLoad([page, other]);
    render(<ItemOverlays />);
    act(() => useItemMenuStore.getState().open('tag', [page, other], { x: 0, y: 0 }));
    fireEvent.click(screen.getByRole('button', { name: 'work' }));
    await vi.waitFor(() => expect(update).toHaveBeenCalledWith('p2', { tags: ['work'] }));
    expect(update).toHaveBeenCalledTimes(2);
  });
});

describe('the color picker', () => {
  it('sets a color on every item and can clear it', async () => {
    const update = vi.spyOn(useItemsStore.getState(), 'updateItem').mockResolvedValue();
    render(<ItemOverlays />);
    act(() => useItemMenuStore.getState().open('color', [folder, page], { x: 0, y: 0 }));
    // Several items: colors only, no icon picker.
    expect(screen.queryByPlaceholderText('Search icons')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    await vi.waitFor(() => expect(update).toHaveBeenCalledWith('pg', { color: '' }));
    expect(update).toHaveBeenCalledWith('fo', { color: '' });
  });

  it('offers the icon picker for a single item', () => {
    render(<ItemOverlays />);
    act(() => useItemMenuStore.getState().open('color', [folder], { x: 0, y: 0 }));
    const dialog = screen.getByRole('dialog', { name: 'Choose an icon' });
    expect(screen.getByPlaceholderText('Search icons')).toBeInTheDocument();
    // The picker is 400px wide; the panel's 320px menu cap would let it spill out.
    expect(dialog.className).toContain('!max-w-none');
  });
});

describe('the delete confirmation', () => {
  it('asks about the trash, and runs the callback only when confirmed', () => {
    const onConfirm = vi.fn();
    render(<ItemOverlays />);
    act(() => useDeleteConfirmStore.getState().requestDelete({ count: 0, onConfirm }));
    const dialog = screen.getByRole('dialog', { name: 'Empty the trash?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(onConfirm).not.toHaveBeenCalled();
    act(() => useDeleteConfirmStore.getState().requestDelete({ count: 3, onConfirm }));
    expect(screen.getByRole('dialog', { name: 'Delete 3 items forever?' })).toHaveTextContent('These 3 items will be deleted for good.');
    fireEvent.click(screen.getByRole('button', { name: 'Delete forever' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
