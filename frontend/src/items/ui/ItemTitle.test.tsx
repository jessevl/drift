/**
 * @file ItemTitle.test.tsx
 * @description Tests the item title: the icon button opens the picker for the item, the name turns into a field that saves on Enter and cancels on Escape, and F2 renames from anywhere except inside a field; in the docked bar's crumb the name opens Move (an index page moves as its page folder).
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { useItemMenuStore } from '@/stores/itemMenuStore';
import { useRenameStore } from '@/stores/renameStore';
import { useDestinationPickerStore } from '@/stores/destinationPickerStore';
import { useItemsStore } from '@/stores/itemsStore';
import { TitleIconButton, TitleName } from './ItemTitle';

const rename = vi.hoisted(() => vi.fn());
vi.mock('@/items/actions/operations', async (original) => ({ ...(await original<typeof import('@/items/actions/operations')>()), renameItem: rename }));

const board = makeItem({ id: 'b', type: 'whiteboard', name: 'Kitchen moodboard.dboard' });

beforeEach(() => {
  useItemMenuStore.getState().close();
  useRenameStore.getState().stop();
});
afterEach(() => vi.clearAllMocks());

describe('TitleIconButton', () => {
  it('opens the icon and color picker for the item', () => {
    render(
      <TitleIconButton item={board}>
        <span>glyph</span>
      </TitleIconButton>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add icon and color' }));
    const overlay = useItemMenuStore.getState().overlay;
    expect(overlay?.kind).toBe('color');
    expect(overlay?.items.map((i) => i.id)).toEqual(['b']);
  });

  it('says "Change" once the item has an icon or color', () => {
    render(
      <TitleIconButton item={{ ...board, color: 'green' }}>
        <span>glyph</span>
      </TitleIconButton>,
    );
    expect(screen.getByRole('button', { name: 'Change icon and color' })).toBeInTheDocument();
  });
});

describe('TitleName', () => {
  it('shows the name without its extension, as a button', () => {
    render(<TitleName item={board} />);
    expect(screen.getByRole('button', { name: 'Kitchen moodboard' })).toBeInTheDocument();
  });

  it('turns into a field on click, keeps the extension out of it, and saves on Enter', () => {
    render(<TitleName item={board} />);
    fireEvent.click(screen.getByRole('button', { name: 'Kitchen moodboard' }));
    const field = screen.getByRole('textbox', { name: 'Rename Kitchen moodboard.dboard' });
    expect(field).toHaveValue('Kitchen moodboard');
    expect(screen.getByText('↵ save · Esc cancel')).toBeInTheDocument();
    fireEvent.change(field, { target: { value: 'Floor sketches' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(rename).toHaveBeenCalledWith(board, 'Floor sketches');
    expect(useRenameStore.getState().renamingId).toBeNull();
  });

  it('cancels on Escape without renaming', () => {
    render(<TitleName item={board} />);
    fireEvent.click(screen.getByRole('button', { name: 'Kitchen moodboard' }));
    const field = screen.getByRole('textbox', { name: /^Rename/ });
    fireEvent.change(field, { target: { value: 'Other' } });
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(rename).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Kitchen moodboard' })).toBeInTheDocument();
  });

  it('starts renaming on F2 from the page, but not from inside another field', () => {
    render(
      <>
        <TitleName item={board} />
        <input aria-label="elsewhere" />
      </>,
    );
    fireEvent.keyDown(screen.getByLabelText('elsewhere'), { key: 'F2' });
    expect(useRenameStore.getState().renamingId).toBeNull();
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true }));
    });
    expect(useRenameStore.getState()).toMatchObject({ renamingId: 'b', surface: 'header' });
  });

  it('opens Move instead in the crumb, for the page folder of an index page, and F2 still renames', () => {
    const folder = makeItem({ id: 'pf', type: 'folder', name: 'Guide.dpages', index: 'ix' });
    const index = makeItem({ id: 'ix', type: 'page', name: 'Guide.dpage', parent: 'pf' });
    useItemsStore.setState({ byId: { pf: folder, ix: index }, childIds: { '': ['pf'], pf: ['ix'] } });
    render(<TitleName item={index} action="move" />);
    fireEvent.click(screen.getByRole('button', { name: /Guide/ }));
    expect(useDestinationPickerStore.getState()).toMatchObject({ mode: 'move', items: [folder] });
    fireEvent.keyDown(window, { key: 'F2' });
    expect(useRenameStore.getState()).toMatchObject({ renamingId: 'ix', surface: 'header' });
    act(() => useDestinationPickerStore.getState().close());
  });
});
