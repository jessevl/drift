/**
 * @file WhereSheet.test.tsx
 * @description The phone title's sheet: the folders the item is in open on a tap, a recent place moves it in one tap (an index page moves as its page folder, and never into itself or where it is), "Somewhere else…" opens Move, and Rename turns it into a Rename sheet whose Done saves and Cancel does not.
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTree } from '@/test-utils/items';
import { useDestinationPickerStore } from '@/stores/destinationPickerStore';
import { useItemsStore } from '@/stores/itemsStore';
import { useRecentPlacesStore } from '@/stores/recentPlacesStore';
import { useRenameStore } from '@/stores/renameStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import type { Crumb } from './crumbs';

const push = vi.hoisted(() => vi.fn());
const ops = vi.hoisted(() => ({ moveItemsTo: vi.fn(() => Promise.resolve(true)), renameItem: vi.fn() }));
vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ history: { push } }) }));
vi.mock('@/items/actions/operations', async (original) => ({ ...(await original<typeof import('@/items/actions/operations')>()), ...ops }));
vi.mock('../useKeyboardInset', () => ({ useKeyboardInset: () => ({ isKeyboardOpen: false, bottomInset: 0 }) }));

const { WhereSheet } = await import('./WhereSheet');

const tree = buildTree({
  Work: { type: 'folder', children: { Guide: { type: 'folder', index: 'GuideIndex', children: { GuideIndex: {}, Setup: {} } } } },
  Trips: { type: 'folder' },
});
const trail: Crumb[] = [
  { key: 'pages', label: 'Pages', href: '/pages' },
  { key: 'Work', label: 'Work', href: '/drive/f/Work' },
  { key: 'GuideIndex', label: 'Guide', current: true },
];

beforeEach(() => {
  push.mockReset();
  ops.moveItemsTo.mockClear();
  useItemsStore.getState().applyBulkLoad(tree);
  useWorkspaceStore.setState({ currentWorkspaceId: 'w' });
  useRecentPlacesStore.setState({ byWorkspace: { w: { used: ['Work', 'Guide', 'Trips'], opened: [] } } });
  useRenameStore.getState().stop();
});

function open(onClose = vi.fn()) {
  const index = useItemsStore.getState().byId.GuideIndex;
  if (!index) throw new Error('fixture');
  render(<WhereSheet item={index} trail={trail} onClose={onClose} />);
  return onClose;
}

describe('WhereSheet', () => {
  it('lists the folders it is in, which open on a tap', () => {
    open();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Work' }));
    expect(push).toHaveBeenCalledWith('/drive/f/Work');
  });

  it('moves the page with its folder to a recent place, never where it is or into itself', async () => {
    open();
    // Work holds it already and Guide is the page itself: only Trips is offered.
    expect(screen.getAllByRole('menuitem').map((entry) => entry.textContent)).toEqual(['Pages', 'Work', 'Trips', 'Somewhere else…', 'Rename', 'Copy link', 'Details']);
    await act(async () => fireEvent.click(screen.getByRole('menuitem', { name: 'Trips' })));
    expect(ops.moveItemsTo).toHaveBeenCalledWith([expect.objectContaining({ id: 'Guide' })], 'Trips');
  });

  it('opens Move for the page folder from Somewhere else…', () => {
    open();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Somewhere else…' }));
    expect(useDestinationPickerStore.getState()).toMatchObject({ mode: 'move', items: [expect.objectContaining({ id: 'Guide' })] });
    act(() => useDestinationPickerStore.getState().close());
  });

  it('renames in its head and closes when the name is saved', () => {
    const onClose = open();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
    const field = screen.getByRole('textbox', { name: /^Rename/ });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: 'Handbook' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(ops.renameItem).toHaveBeenCalledWith(expect.objectContaining({ id: 'GuideIndex' }), 'Handbook');
    expect(onClose).toHaveBeenCalled();
  });

  it('saves on Done and leaves the name on Cancel, closing either way', () => {
    const onDone = open();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
    expect(screen.getByText('Rename')).toBeInTheDocument();
    const field = screen.getByRole('textbox', { name: /^Rename/ });
    field.focus();
    fireEvent.change(field, { target: { value: 'Atlas' } });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(ops.renameItem).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'GuideIndex' }), 'Atlas');
    expect(onDone).toHaveBeenCalled();
  });

  it('leaves the name alone on Cancel', () => {
    ops.renameItem.mockClear();
    const onCancel = open();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
    const field = screen.getByRole('textbox', { name: /^Rename/ });
    fireEvent.change(field, { target: { value: 'Nope' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(ops.renameItem).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalled();
  });
});
