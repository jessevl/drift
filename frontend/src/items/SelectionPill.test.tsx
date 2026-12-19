/**
 * @file SelectionPill.test.tsx
 * @description Tests the selection pill: hidden with nothing selected, the count, and each action applying to every selected item (Move as one request, Delete, Tag, Download, Clear), and system folders locking Move and Delete.
 * Used by: Vitest.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { SelectionPill } from './SelectionPill';
import { useItemMenuStore } from '@/stores/itemMenuStore';
import { usePhotoEditStore } from '@/stores/photoEditStore';
import { usePhotoPasteStore } from '@/stores/photoPasteStore';
import { defaultRecipe } from './edit/photo/engine/recipe';
import type { ItemCommands } from './actions/useItemCommands';

function setup(items = [makeItem({ id: 'a', type: 'page' }), makeItem({ id: 'b', type: 'file' })]) {
  const commands = { moveTo: vi.fn(), trash: vi.fn(), tag: vi.fn(), download: vi.fn() } as unknown as ItemCommands;
  const onClear = vi.fn();
  render(<SelectionPill items={items} commands={commands} onClear={onClear} />);
  return { commands, onClear, items };
}

describe('SelectionPill (photos)', () => {
  const photos = [makeItem({ id: 'a', type: 'file', mime: 'image/jpeg', name: 'a.jpg' }), makeItem({ id: 'b', type: 'file', mime: 'image/jpeg', name: 'b.jpg' })];
  const share = Object.getOwnPropertyDescriptor(navigator, 'share');

  afterEach(() => {
    Reflect.deleteProperty(navigator, 'share');
    Reflect.deleteProperty(navigator, 'canShare');
    if (share) Object.defineProperty(navigator, 'share', share);
  });

  it('has a Favorite heart that hearts the whole selection', () => {
    const toggleStar = vi.fn();
    render(<SelectionPill photos items={photos} commands={{ toggleStar } as unknown as ItemCommands} onClear={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Favorite' }));
    expect(toggleStar).toHaveBeenCalledWith(photos, false, true);
  });

  it('adds a view\'s own actions before Delete, with the timeline\'s actions and look (an album)', () => {
    const remove = vi.fn();
    const own = [
      { id: 'cover', label: 'Use as cover', icon: 'cover' as const, disabled: true, onClick: vi.fn() },
      { id: 'remove', label: 'Remove from album', icon: 'minus' as const, onClick: remove, row: true },
    ];
    render(<SelectionPill photos items={photos} commands={{} as ItemCommands} onClear={vi.fn()} onAddToAlbum={vi.fn()} own={own} />);
    expect(screen.getByRole('status', { name: '2 selected' })).toBeInTheDocument();
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Clear', 'Favorite', 'Add to album', 'Download', 'Use as cover', 'Remove from album', 'Delete']);
    expect(screen.getByRole('button', { name: 'Use as cover' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Delete' }).className).toMatch(/coral-ink/);
    fireEvent.click(screen.getByRole('button', { name: 'Remove from album' }));
    expect(remove).toHaveBeenCalled();
  });

  it('offers Send where the browser can share files, and not where it cannot', () => {
    const { unmount } = render(<SelectionPill photos items={photos} commands={{} as ItemCommands} onClear={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
    unmount();
    Object.defineProperty(navigator, 'share', { value: vi.fn(), configurable: true });
    Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
    render(<SelectionPill photos items={photos} commands={{} as ItemCommands} onClear={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Send' })).toBeInTheDocument();
  });
});

describe('SelectionPill', () => {
  it('shows nothing when nothing is selected', () => {
    render(<SelectionPill items={[]} commands={{} as ItemCommands} onClear={vi.fn()} />);
    expect(screen.queryByTestId('selection-pill')).toBeNull();
  });

  it('is a toolbar with the count', () => {
    setup();
    expect(screen.getByRole('toolbar', { name: 'Selection actions' })).toBeInTheDocument();
    expect(screen.getByRole('status', { name: '2 selected' })).toHaveTextContent('2');
  });

  it('has no Share until sharing exists', () => {
    setup();
    expect(screen.queryByRole('button', { name: /share/i })).toBeNull();
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Clear', 'Download', 'Move', 'Tag', 'Star', 'More actions', 'Delete']);
  });

  it('moves, deletes and downloads every selected item', () => {
    const { commands, items } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Move' }));
    expect(commands.moveTo).toHaveBeenCalledWith(items);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(commands.trash).toHaveBeenCalledWith(items);
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    expect(commands.download).toHaveBeenCalledWith(items);
  });

  it('offers Set location to photos when the view can handle it, for every selected photo', () => {
    const items = [makeItem({ id: 'a', type: 'file' }), makeItem({ id: 'b', type: 'file' })];
    const onSetLocation = vi.fn();
    render(<SelectionPill photos items={items} commands={{} as ItemCommands} onClear={vi.fn()} onSetLocation={onSetLocation} />);
    fireEvent.click(screen.getByRole('button', { name: 'Set location' }));
    expect(onSetLocation).toHaveBeenCalledWith(items);
  });

  it('opens the tag picker for every selected item', () => {
    const { commands, items } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Tag' }));
    expect(commands.tag).toHaveBeenCalledWith(items, expect.objectContaining({ x: expect.any(Number), y: expect.any(Number) }));
  });

  it('stars every selected item and opens the item menu from More', () => {
    const toggleStar = vi.fn();
    const commands = { toggleStar } as unknown as ItemCommands;
    const items = [makeItem({ id: 'a', type: 'page' })];
    render(<SelectionPill items={items} commands={commands} onClear={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Star' }));
    expect(toggleStar).toHaveBeenCalledWith(items);
    fireEvent.click(screen.getByRole('button', { name: 'More actions' }));
    expect(useItemMenuStore.getState().overlay?.items).toEqual(items);
  });

  it('draws every action with a Drift line icon and Delete last', () => {
    setup();
    const bar = screen.getByRole('toolbar', { name: 'Selection actions' });
    expect(bar.querySelectorAll('svg[data-line]').length).toBeGreaterThanOrEqual(6);
    const buttons = screen.getAllByRole('button');
    expect(buttons[buttons.length - 1]).toHaveAccessibleName('Delete');
  });

  it('clears the selection', () => {
    const { onClear } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(onClear).toHaveBeenCalled();
  });

  it('locks Move and Delete when a system folder is selected', () => {
    setup([makeItem({ id: 'p', type: 'folder', system: 'pages' })]);
    expect(screen.getByRole('button', { name: 'Move' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Tag' })).toBeEnabled();
  });

  it('offers Paste edits on photos once an edit is copied, and asks which parts to paste', () => {
    const photos = [makeItem({ id: 'p', type: 'file', mime: 'image/jpeg', name: 'P.jpg' }), makeItem({ id: 'v', type: 'file', mime: 'video/mp4', name: 'V.mp4' })];
    const commands = { download: vi.fn(), trash: vi.fn() } as unknown as ItemCommands;
    usePhotoEditStore.setState({ copied: null });
    const { unmount } = render(<SelectionPill items={photos} commands={commands} onClear={vi.fn()} photos />);
    expect(screen.queryByRole('button', { name: 'Paste edits' })).toBeNull();
    unmount();
    usePhotoEditStore.setState({ copied: defaultRecipe() });
    const start = vi.fn();
    usePhotoPasteStore.setState({ start });
    render(<SelectionPill items={photos} commands={commands} onClear={vi.fn()} photos />);
    fireEvent.click(screen.getByRole('button', { name: 'Paste edits' }));
    expect(screen.getByRole('checkbox', { name: 'Crop and straighten' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Light' })).toBeChecked();
    expect(screen.getByText(/Videos and files the editor cannot open/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Paste to 1 photo' }));
    expect(start).toHaveBeenCalledWith([{ id: 'p', name: 'P.jpg' }], expect.anything(), expect.not.arrayContaining(['geometry']));
  });
});

