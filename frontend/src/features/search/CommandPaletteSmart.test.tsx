/**
 * @file CommandPaletteSmart.test.tsx
 * @description The palette and smart folders: the empty palette lists them with their counts, "Save as smart folder" and ⌘S appear only while there is a search to save, ⌘S creates the folder from the typed text and chips and opens it, and ⌘S does nothing outside the palette.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';

const nav = { goToItem: vi.fn(), router: { history: { push: vi.fn() }, state: { location: { pathname: '/drive' } } } };
vi.mock('@/app/useRouterNavigation', () => ({ useRouterNavigation: () => nav }));
vi.mock('@/app/shell/useCreate', () => ({ useCreate: () => ({ run: vi.fn() }) }));
vi.mock('@/api/searchApi', () => ({ searchWorkspace: async () => ({ items: [], tasks: [] }) }));
const createSmartFolder = vi.fn();
vi.mock('@/features/smart/createSmart', () => ({ createSmartFolder: (...args: unknown[]) => createSmartFolder(...args) }));

const { CommandPalette } = await import('./CommandPalette');
const { useItemsStore } = await import('@/stores/itemsStore');
const { useSmartCountsStore } = await import('@/stores/smartCountsStore');
const { useUIStore } = await import('@/stores/uiStore');
const { useWorkspaceStore } = await import('@/stores/workspaceStore');

const typeIn = (value: string) => fireEvent.change(screen.getByRole('combobox'), { target: { value } });

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  createSmartFolder.mockResolvedValue({ id: 'new1' });
  useItemsStore.getState().applyBulkLoad([makeItem({ id: 's1', type: 'smart', name: 'Needs me.dsmart', excerpt: 'Tasks · assigned to you' }), makeItem({ id: 'p1', type: 'page', name: 'Plan.dpage' })]);
  useSmartCountsStore.setState({ counts: { s1: { total: 6, capped: false } } });
  useWorkspaceStore.setState({ currentWorkspaceId: 'w' });
  useUIStore.setState({ paletteQuery: '', paletteFilters: {} });
});

describe('the palette and smart folders', () => {
  it('lists smart folders under "Saved as smart folders" with their count', () => {
    render(<CommandPalette open onClose={vi.fn()} />);
    const group = screen.getByRole('group', { name: 'Saved as smart folders' });
    expect(group).toHaveTextContent('Needs me');
    expect(group).toHaveTextContent('6 matches');
    expect(screen.getByRole('group', { name: 'Recent' })).not.toHaveTextContent('Needs me');
  });

  it('offers to save only while there is a search to save', () => {
    render(<CommandPalette open onClose={vi.fn()} />);
    expect(screen.queryByText('Save as smart folder')).toBeNull();
    typeIn('#tax 2026');
    expect(screen.getByText('Save as smart folder')).toBeInTheDocument();
  });

  it('saves the search with ⌘S, from the text and the chips, and opens the new folder', async () => {
    const onClose = vi.fn();
    useUIStore.setState({ paletteFilters: { kinds: ['pdf'] } });
    render(<CommandPalette open onClose={onClose} />);
    typeIn('#tax 2026');
    const event = new KeyboardEvent('keydown', { key: 's', metaKey: true, bubbles: true, cancelable: true });
    screen.getByRole('combobox').dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    await waitFor(() => expect(createSmartFolder).toHaveBeenCalledTimes(1));
    const made = createSmartFolder.mock.calls[0]?.[0] as { name: string; doc: { show: string[]; root: { rules: unknown[] } } };
    expect(made.name).toBe('Pdf files tax 2026');
    expect(made.doc.show).toEqual(['file']);
    expect(made.doc.root.rules).toEqual([
      { field: 'text', op: 'contains', value: '2026' },
      { field: 'tag', op: 'has_any', value: ['tax'] },
      { field: 'kind', op: 'is', value: ['pdf'] },
    ]);
    await waitFor(() => expect(nav.goToItem).toHaveBeenCalledWith('new1'));
    expect(onClose).toHaveBeenCalled();
  });

  it('keeps ⌘S from saving the page and saves nothing when there is no search', () => {
    render(<CommandPalette open onClose={vi.fn()} />);
    const event = new KeyboardEvent('keydown', { key: 's', ctrlKey: true, bubbles: true, cancelable: true });
    screen.getByRole('combobox').dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(createSmartFolder).not.toHaveBeenCalled();
  });

  it('does nothing outside the palette', () => {
    render(<CommandPalette open={false} onClose={vi.fn()} />);
    const event = new KeyboardEvent('keydown', { key: 's', metaKey: true, bubbles: true, cancelable: true });
    document.body.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(createSmartFolder).not.toHaveBeenCalled();
  });
});
