/**
 * @file CreateHost.test.tsx
 * @description The create chooser as the + opens it on a phone: on a page it starts Inside this page with a page as the main thing, a chip moves the place (and the side is remembered for the view), a tile runs in the chosen place, a preset place leads the row, and Choose… asks the place picker and comes back with that folder.
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTree } from '@/test-utils/items';
import { useCreateSheetStore } from '@/stores/createSheetStore';
import { useDestinationPickerStore } from '@/stores/destinationPickerStore';
import { useItemsStore } from '@/stores/itemsStore';
import { useRecentPlacesStore } from '@/stores/recentPlacesStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { chosenPlace } from './createPlaces';

const route = vi.hoisted(() => ({ pathname: '/i/Soup', view: 'pages' }));
const run = vi.hoisted(() => vi.fn());
vi.mock('@tanstack/react-router', () => ({ useLocation: () => route }));
vi.mock('@frameer/shell/useShellMode', async (original) => ({ ...(await original<typeof import('@frameer/shell/useShellMode')>()), useIsMobile: () => true }));
vi.mock('./useCreate', () => ({ useCreate: () => ({ run, view: route.view }) }));

const { CreateHost } = await import('./CreateHost');

const tree = buildTree({ Recipes: { type: 'folder', children: { Soup: {} } }, Trips: { type: 'folder' } });

beforeEach(() => {
  run.mockReset();
  route.pathname = '/i/Soup';
  route.view = 'pages';
  useItemsStore.getState().applyBulkLoad(tree);
  useWorkspaceStore.setState({ currentWorkspaceId: 'w' });
  useRecentPlacesStore.setState({ byWorkspace: {}, pageSideByView: {} });
  useCreateSheetStore.getState().hide();
});

const where = () => within(screen.getByRole('region', { name: 'Where' }));
const pressed = () => where().getAllByRole('button', { pressed: true }).map((button) => button.textContent);

describe('CreateHost', () => {
  it('starts inside the open page, with a new page as the main thing, and runs there', () => {
    render(<CreateHost />);
    act(() => useCreateSheetStore.getState().show());
    expect(screen.getByTestId('create-sheet')).toBeInTheDocument();
    expect(pressed()).toEqual(['Inside this pagea subpage']);
    fireEvent.click(screen.getByRole('button', { name: /^New page/ }));
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ type: 'page' }), { place: expect.objectContaining({ kind: 'inside', pageId: 'Soup' }) });
    expect(useCreateSheetStore.getState().open).toBe(false);
  });

  it('moves to Next to it on a chip, runs a tile there and starts there next time in this view', () => {
    const { unmount } = render(<CreateHost />);
    act(() => useCreateSheetStore.getState().show());
    fireEvent.click(where().getByRole('button', { name: /^Next to it/ }));
    expect(screen.getByRole('button', { name: /^New page/ })).toHaveTextContent('in Recipes');
    fireEvent.click(screen.getByRole('button', { name: 'Folder' }));
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ type: 'folder' }), { place: expect.objectContaining({ kind: 'next', parent: 'Recipes' }) });
    unmount();
    render(<CreateHost />);
    act(() => useCreateSheetStore.getState().show());
    expect(pressed()).toEqual(['Next to itin Recipes']);
  });

  it('leads with a preset place, and Choose… comes back with the folder picked', () => {
    render(<CreateHost />);
    act(() => useCreateSheetStore.getState().show({ preset: chosenPlace(useItemsStore.getState(), 'Trips') }));
    expect(pressed()).toEqual(['Tripschosen']);
    fireEvent.click(where().getByRole('button', { name: /^Choose/ }));
    expect(useCreateSheetStore.getState().open).toBe(false);
    const picker = useDestinationPickerStore.getState();
    expect(picker.mode).toBe('choose');
    act(() => picker.onChoose?.('Recipes'));
    expect(pressed()).toEqual(['Next to itin Recipes']);
  });

  it('offers only a new page inside a page, which holds only pages', () => {
    render(<CreateHost />);
    act(() => useCreateSheetStore.getState().show());
    expect(screen.queryByRole('region', { name: 'Or add' })).toBeNull();
    expect(screen.getByText('A page holds only pages. For anything else, choose Next to it.')).toBeInTheDocument();
    fireEvent.click(where().getByRole('button', { name: /^Next to it/ }));
    expect(screen.getByRole('region', { name: 'Or add' })).toBeInTheDocument();
  });

  it('groups the tiles into Or add, Office files and Upload, each tile with its glass icon', () => {
    render(<CreateHost />);
    act(() => useCreateSheetStore.getState().show());
    fireEvent.click(where().getByRole('button', { name: /^Next to it/ }));
    const names = (title: string) => within(screen.getByRole('region', { name: title })).getAllByRole('button').map((button) => button.textContent);
    expect(names('Or add')).toEqual(expect.arrayContaining(['Task list', 'Whiteboard', 'Base', 'Smart folder', 'Task']));
    expect(names('Office files')).toEqual(['Document', 'Spreadsheet', 'Presentation']);
    expect(names('Upload')).toEqual(['Upload files', 'Upload folder']);
    // Every tile and the main button draw a glass icon (an svg with the glass defs), never a line icon.
    for (const button of within(screen.getByTestId('create-sheet')).getAllByRole('button')) {
      if (/^(New |Upload|Document|Spreadsheet|Presentation|Task|Page|Whiteboard|Base|Smart|Folder)/.test(button.textContent ?? '')) expect(button.querySelector('svg linearGradient, svg filter')).not.toBeNull();
    }
  });

  it('in the Drive leads with Upload, then Take photo, then New folder', () => {
    route.pathname = '/drive';
    route.view = 'drive';
    render(<CreateHost />);
    act(() => useCreateSheetStore.getState().show());
    const upload = screen.getByRole('button', { name: /^Upload files/ });
    expect(upload).toBeInTheDocument();
    // Every entry is drawn with its glass icon, the main button's too.
    expect(upload.querySelector('svg linearGradient, svg filter')).not.toBeNull();
    const tiles = within(screen.getByRole('region', { name: 'Or add' })).getAllByRole('button').map((button) => button.textContent);
    expect(tiles.slice(0, 2)).toEqual(['Take photo', 'Folder']);
    fireEvent.click(screen.getByRole('button', { name: 'Take photo' }));
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ type: 'camera' }), expect.anything());
  });
});
