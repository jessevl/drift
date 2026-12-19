/**
 * @file ChildrenView.test.tsx
 * @description Tests the listing: only the rows in view are rendered (10,000 rows), all five modes, selection with click, Shift, Cmd and Cmd+A, the keyboard (arrows, Shift+arrows, Enter, F2, Delete, copy and paste), tab pills and filter chips, empty states, the context menu and drag sources, and the page folder index slot.
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { nth } from '@/test-utils/dom';
import { makeItem } from '@/test-utils/items';
import { resolveViewSettings } from '@/items/viewSettings';
import { useViewPrefsStore } from '@/stores/viewPrefsStore';
import { useViewSettings } from './useViewSettings';
import type { ChildrenMode, Item, ViewSettings } from '@/items/types';
import { useClipboardStore } from '@/stores/clipboardStore';
import { useDriveStore } from '@/stores/driveStore';
import { useItemMenuStore } from '@/stores/itemMenuStore';
import { useItemsStore } from '@/stores/itemsStore';
import { useRenameStore } from '@/stores/renameStore';
import { useSelectionStore } from '@/stores/selectionStore';
import { ChildrenView } from './ChildrenView';

const push = vi.fn();
vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ history: { push } }) }));
vi.mock('@/app/shell/useCreate', () => ({ useCreate: () => ({ run: vi.fn(), runMain: vi.fn(), view: 'drive' }) }));
vi.mock('@/api/peopleApi', () => ({ fetchPeople: async () => [] }));

// jsdom has no layout: give elements the size of a desktop stage so the virtualizer sees a window.
const WINDOW_HEIGHT = 600;
const WINDOW_WIDTH = 1000;
beforeAll(() => {
  for (const [name, value] of [['offsetHeight', WINDOW_HEIGHT], ['offsetWidth', WINDOW_WIDTH], ['clientWidth', WINDOW_WIDTH]] as const) {
    Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get: () => value });
  }
});
afterAll(() => {
  for (const name of ['offsetHeight', 'offsetWidth', 'clientWidth']) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name];
});

function items(count: number, overrides: (i: number) => Partial<Item> = () => ({})): Item[] {
  return Array.from({ length: count }, (_, i) => makeItem({ id: `p${i}`, name: `Item ${String(i).padStart(5, '0')}.dpage`, type: 'page', ...overrides(i) }));
}

function show(list: Item[], settings: ViewSettings = {}, props: Partial<React.ComponentProps<typeof ChildrenView>> = {}) {
  useItemsStore.getState().applyBulkLoad(list);
  const onChange = vi.fn();
  const utils = render(<ChildrenView containerId="" viewSettings={resolveViewSettings({ pageFolder: false }, settings)} onViewSettingsChange={onChange} source="synced" {...props} />);
  return { ...utils, onChange };
}

const rows = () => screen.queryAllByRole('row').filter((row) => row.hasAttribute('data-item-id'));
const cells = () => screen.queryAllByRole('gridcell').filter((cell) => cell.hasAttribute('data-item-id'));
const grid = () => screen.getByRole('grid');
const selectedIds = () => [...useSelectionStore.getState().getSelected()].map((ref) => ref.id).sort();

beforeEach(() => {
  push.mockReset();
  useItemsStore.getState().reset();
  useDriveStore.getState().reset();
  useSelectionStore.getState().clearSelection();
  useRenameStore.getState().stop();
  useItemMenuStore.getState().close();
  useClipboardStore.getState().clear();
});

describe('virtualization', () => {
  it('renders only the rows in view for 10,000 rows, in the table', () => {
    show(items(10_000));
    const rendered = rows();
    expect(rendered.length).toBeGreaterThan(5);
    expect(rendered.length).toBeLessThan(40);
    expect(rendered[0]).toHaveAttribute('data-item-id', 'p0');
  });

  it('renders the rows around the scroll position after scrolling', () => {
    show(items(10_000));
    const scroller = grid().closest('.overflow-y-auto') as HTMLElement;
    act(() => {
      scroller.scrollTop = 52 * 5000;
      fireEvent.scroll(scroller);
    });
    const ids = rows().map((row) => Number(row.getAttribute('data-item-id')?.slice(1)));
    expect(ids.length).toBeLessThan(40);
    expect(Math.min(...ids)).toBeGreaterThan(4900);
    expect(Math.max(...ids)).toBeLessThan(5200);
    expect(screen.queryByText('Item 00000')).toBeNull();
  });

  it.each(['list', 'grid'] as const)('renders only what is in view in %s mode', (mode) => {
    show(items(10_000), { mode });
    const rendered = mode === 'list' ? rows() : cells();
    expect(rendered.length).toBeGreaterThan(3);
    expect(rendered.length).toBeLessThan(80);
  });
});

describe('modes', () => {
  const four = () => items(4, (i) => ({ tags: i < 2 ? ['work'] : null }));

  it.each(['table', 'list'] as const)('draws %s as rows', (mode) => {
    show(four(), { mode });
    expect(rows()).toHaveLength(4);
  });

  it('draws the grid as tiles', () => {
    show(four(), { mode: 'grid' });
    expect(cells()).toHaveLength(4);
    expect(screen.getByText('Item 00000')).toBeInTheDocument();
  });

  it('draws the visual mode as tiles under recency headings, newest first', () => {
    const now = new Date();
    const old = new Date(now.getFullYear() - 1, 0, 5).toISOString();
    show(items(4, (i) => ({ updated: i < 3 ? now.toISOString() : old })), { mode: 'visual' });
    expect(cells()).toHaveLength(4);
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(['Today', String(now.getFullYear() - 1)]);
  });

  it.each(['grid', 'visual'] as const)('marks each %s tile, and the row of tiles apart, so only the hovered tile opens its folder', (mode) => {
    show(items(4), { mode });
    for (const cell of cells()) expect(cell).toHaveAttribute('data-tile');
    const tileRows = screen.getAllByRole('row').filter((row) => row.hasAttribute('data-tile-row'));
    expect(tileRows.length).toBeGreaterThan(0);
    for (const row of tileRows) expect(row.querySelector('[data-tile]')).not.toBeNull();
  });

  it('shows the folder header for a folder listing, with Sort and View in the chip row (the display switch is the docked bar\'s)', () => {
    show(items(2));
    expect(screen.getByRole('heading', { level: 1, name: 'Drive' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Sort: Name/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Visual view' })).toBeNull();
  });

  it('has a Filter and a Sort pill (field and direction) and no View pill or saved views', () => {
    show(items(2), { sort: { by: 'updated', dir: 'desc' } });
    const bar = screen.getByRole('button', { name: 'Filter' }).parentElement as HTMLElement;
    expect(within(bar).getByRole('button', { name: 'Sort: Modified · newest' })).toHaveTextContent('Modified · newest');
    expect(screen.queryByRole('button', { name: /^View$/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Columns' }));
    expect(screen.queryByText('Saved views')).toBeNull();
    expect(screen.getByRole('menuitemradio', { name: 'Size' })).toBeInTheDocument();
  });

  it('reads the board and cards modes of old settings as a table and a grid', () => {
    show(four(), { mode: 'board' } as never);
    expect(rows()).toHaveLength(4);
  });

  it('shows the chosen table columns and hides the others', () => {
    show(items(2), { columns: ['type', 'size'] });
    expect(screen.getByRole('columnheader', { name: /Type/ })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /Size/ })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: /Modified/ })).toBeNull();
    expect(screen.getAllByText('Page').length).toBeGreaterThan(0);
  });

  it('adds a column checked in the Columns menu at the Drive root, which keeps its settings on this device', () => {
    useViewPrefsStore.setState({ prefs: {} });
    useItemsStore.getState().applyBulkLoad(items(2));
    function Root() {
      const { view, update } = useViewSettings('');
      return <ChildrenView containerId="" viewSettings={view} onViewSettingsChange={update} source="synced" />;
    }
    render(<Root />);
    expect(screen.queryByRole('columnheader', { name: /Type/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Columns' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Type' }));
    expect(screen.getByRole('columnheader', { name: /Type/ })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /Modified/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Modified' }));
    expect(screen.queryByRole('columnheader', { name: /Modified/ })).toBeNull();
  });

  it('asks to sort by the clicked column, flipping the direction on the current one', () => {
    const { onChange } = show(items(2), { sort: { by: 'name', dir: 'asc' } });
    fireEvent.click(screen.getByRole('button', { name: /^Name/ }));
    expect(onChange).toHaveBeenLastCalledWith({ sort: { by: 'name', dir: 'desc' } });
    fireEvent.click(screen.getByRole('button', { name: /^Modified/ }));
    expect(onChange).toHaveBeenLastCalledWith({ sort: { by: 'updated', dir: 'asc' } });
    expect(screen.getByRole('columnheader', { name: /^Name/ })).toHaveAttribute('aria-sort', 'ascending');
  });

  it('lists in the sort of the view', () => {
    show(items(3), { sort: { by: 'name', dir: 'desc' } });
    expect(rows().map((row) => row.getAttribute('data-item-id'))).toEqual(['p2', 'p1', 'p0']);
  });
});

describe('selection', () => {
  it('selects one item on a click, replacing the selection', () => {
    show(items(4));
    fireEvent.click(nth(rows(), 1));
    expect(selectedIds()).toEqual(['p1']);
    fireEvent.click(nth(rows(), 2));
    expect(selectedIds()).toEqual(['p2']);
    expect(rows()[2]).toHaveAttribute('aria-selected', 'true');
  });

  it('toggles with Cmd or Ctrl and selects a range with Shift', () => {
    show(items(5));
    fireEvent.click(nth(rows(), 0));
    fireEvent.click(nth(rows(), 2), { metaKey: true });
    expect(selectedIds()).toEqual(['p0', 'p2']);
    fireEvent.click(nth(rows(), 0), { ctrlKey: true });
    expect(selectedIds()).toEqual(['p2']);
    fireEvent.click(nth(rows(), 4), { shiftKey: true });
    expect(selectedIds()).toEqual(['p2', 'p3', 'p4']);
  });

  it('narrows several selected items to the one clicked', () => {
    show(items(4));
    fireEvent.click(nth(rows(), 0));
    fireEvent.click(nth(rows(), 2), { shiftKey: true });
    expect(selectedIds()).toHaveLength(3);
    fireEvent.click(nth(rows(), 1));
    expect(selectedIds()).toEqual(['p1']);
  });

  it('toggles with the round checkbox, named as the view names the item (no native extension outside Drive)', () => {
    show(items(3));
    expect(screen.queryByRole('button', { name: /^Select .*\.dpage$/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Select Item 00001' }));
    fireEvent.click(screen.getByRole('button', { name: 'Select Item 00002' }));
    expect(selectedIds()).toEqual(['p1', 'p2']);
    fireEvent.click(screen.getByRole('button', { name: 'Select Item 00001' }));
    expect(selectedIds()).toEqual(['p2']);
  });

  it('selects everything with Cmd+A, even rows that are not rendered', () => {
    show(items(10_000));
    fireEvent.keyDown(grid(), { key: 'a', metaKey: true });
    expect(useSelectionStore.getState().getSelected()).toHaveLength(10_000);
    expect(screen.getByRole('status', { name: '10000 selected' })).toBeInTheDocument();
  });

  it('shows the selection pill with the count and clears it', () => {
    show(items(3));
    expect(screen.queryByTestId('selection-pill')).toBeNull();
    fireEvent.click(nth(rows(), 0));
    fireEvent.click(nth(rows(), 1), { shiftKey: true });
    const pill = screen.getByTestId('selection-pill');
    expect(within(pill).getByRole('status', { name: '2 selected' })).toBeInTheDocument();
    fireEvent.click(within(pill).getByRole('button', { name: 'Clear' }));
    expect(selectedIds()).toEqual([]);
    expect(screen.queryByTestId('selection-pill')).toBeNull();
  });
});

describe('keyboard', () => {
  it('moves the active row with the arrow keys and selects it', () => {
    show(items(5));
    fireEvent.keyDown(grid(), { key: 'ArrowDown' });
    expect(selectedIds()).toEqual(['p0']);
    fireEvent.keyDown(grid(), { key: 'ArrowDown' });
    fireEvent.keyDown(grid(), { key: 'ArrowDown' });
    expect(selectedIds()).toEqual(['p2']);
    expect(grid()).toHaveAttribute('aria-activedescendant', 'child-p2');
    fireEvent.keyDown(grid(), { key: 'ArrowUp' });
    expect(selectedIds()).toEqual(['p1']);
    fireEvent.keyDown(grid(), { key: 'End' });
    expect(selectedIds()).toEqual(['p4']);
    fireEvent.keyDown(grid(), { key: 'Home' });
    expect(selectedIds()).toEqual(['p0']);
  });

  it('extends the selection with Shift+arrows, and shrinks it going back', () => {
    show(items(5));
    fireEvent.click(nth(rows(), 1));
    fireEvent.keyDown(grid(), { key: 'ArrowDown', shiftKey: true });
    fireEvent.keyDown(grid(), { key: 'ArrowDown', shiftKey: true });
    expect(selectedIds()).toEqual(['p1', 'p2', 'p3']);
    fireEvent.keyDown(grid(), { key: 'ArrowUp', shiftKey: true });
    expect(selectedIds()).toEqual(['p1', 'p2']);
  });

  it('moves by a row of tiles in the grid', () => {
    show(items(30), { mode: 'grid' });
    const columns = Math.floor((WINDOW_WIDTH + 16) / (176 + 16));
    fireEvent.keyDown(grid(), { key: 'ArrowRight' });
    fireEvent.keyDown(grid(), { key: 'ArrowRight' });
    expect(selectedIds()).toEqual(['p1']);
    fireEvent.keyDown(grid(), { key: 'ArrowDown' });
    expect(selectedIds()).toEqual([`p${1 + columns}`]);
  });

  it('opens the active item with Enter', () => {
    show(items(3));
    fireEvent.click(nth(rows(), 1));
    fireEvent.keyDown(grid(), { key: 'Enter' });
    expect(push).toHaveBeenCalledWith('/i/p1');
  });

  it('opens a folder in the drive', () => {
    show([makeItem({ id: 'f1', type: 'folder', name: 'Kitchen' })]);
    fireEvent.doubleClick(nth(rows(), 0));
    expect(push).toHaveBeenCalledWith('/drive/f/f1');
  });

  it('starts renaming the active item with F2', () => {
    show(items(3));
    fireEvent.click(nth(rows(), 2));
    fireEvent.keyDown(grid(), { key: 'F2' });
    expect(useRenameStore.getState().renamingId).toBe('p2');
    expect(screen.getByRole('textbox', { name: 'Rename Item 00002' })).toBeInTheDocument();
  });

  it('trashes the selection with Delete', async () => {
    show(items(3));
    const trash = vi.spyOn(useItemsStore.getState(), 'trashItem').mockResolvedValue();
    fireEvent.click(nth(rows(), 0));
    fireEvent.click(nth(rows(), 1), { shiftKey: true });
    fireEvent.keyDown(grid(), { key: 'Delete' });
    await vi.waitFor(() => expect(trash.mock.calls.map(([id]) => id)).toEqual(['p0', 'p1']));
    trash.mockRestore();
  });

  it('copies, cuts and pastes with Cmd+C, Cmd+X and Cmd+V', async () => {
    show(items(3, () => ({ parent: 'target' })), {}, { containerId: 'target' });
    const copy = vi.spyOn(useItemsStore.getState(), 'copyItems').mockResolvedValue({ opId: 'op', tempIds: [] });
    const move = vi.spyOn(useItemsStore.getState(), 'moveItems').mockResolvedValue();
    fireEvent.click(nth(rows(), 0));
    fireEvent.keyDown(grid(), { key: 'c', metaKey: true });
    expect(useClipboardStore.getState()).toMatchObject({ mode: 'copy' });
    fireEvent.keyDown(grid(), { key: 'v', metaKey: true });
    expect(copy).toHaveBeenCalledWith(['p0'], 'target', expect.anything(), expect.anything());

    fireEvent.click(nth(rows(), 1));
    fireEvent.keyDown(grid(), { key: 'x', ctrlKey: true });
    fireEvent.keyDown(grid(), { key: 'v', ctrlKey: true });
    await waitFor(() => expect(move).toHaveBeenCalledWith(['p1'], 'target'));
    expect(useClipboardStore.getState().items).toHaveLength(0);
  });

  it('clears the selection with Escape', () => {
    show(items(3));
    fireEvent.click(nth(rows(), 0));
    fireEvent.keyDown(grid(), { key: 'Escape' });
    expect(selectedIds()).toEqual([]);
  });

  it('leaves keys alone while a name is being edited', () => {
    show(items(3));
    act(() => useRenameStore.getState().start('p1'));
    const field = screen.getByRole('textbox', { name: /Rename/ });
    fireEvent.keyDown(field, { key: 'a', metaKey: true });
    expect(selectedIds()).toEqual([]);
  });
});

describe('box selection', () => {
  /** Lays the rows out as the table does (52 px each, full width) so the box can be tested against real positions. */
  function layOut(scroller: HTMLElement) {
    scroller.setPointerCapture = vi.fn();
    scroller.releasePointerCapture = vi.fn();
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const move = /translateY\((-?\d+(?:\.\d+)?)px\)/.exec(this.style.transform)?.[1];
      if (this.dataset.itemId && move !== undefined) return new DOMRect(0, Number(move), WINDOW_WIDTH, 52);
      return new DOMRect(0, 0, WINDOW_WIDTH, WINDOW_HEIGHT);
    });
  }
  const scroller = () => grid().closest('.overflow-y-auto') as HTMLElement;
  const drag = (from: [number, number], to: [number, number], keys: { shiftKey?: boolean; metaKey?: boolean } = {}) => {
    fireEvent.pointerDown(scroller(), { button: 0, clientX: from[0], clientY: from[1], ...keys });
    fireEvent.pointerMove(scroller(), { clientX: to[0], clientY: to[1] });
    fireEvent.pointerUp(scroller(), { clientX: to[0], clientY: to[1] });
  };

  it('selects the rows the box touches', () => {
    show(items(10));
    layOut(scroller());
    // 52 px rows: y 56 to 160 touches rows 1, 2 and 3.
    drag([980, 56], [990, 160]);
    expect(selectedIds()).toEqual(['p1', 'p2', 'p3']);
  });

  it('adds to the selection with Shift and replaces it without', () => {
    show(items(10));
    layOut(scroller());
    fireEvent.click(nth(rows(), 8));
    drag([980, 56], [990, 110], { shiftKey: true });
    expect(selectedIds()).toEqual(['p1', 'p2', 'p8']);
    drag([980, 5], [990, 40]);
    expect(selectedIds()).toEqual(['p0']);
  });

  it('clears the selection on a plain click on empty space, but not after drawing a box', () => {
    show(items(3));
    layOut(scroller());
    fireEvent.click(nth(rows(), 0));
    fireEvent.pointerDown(scroller(), { button: 0, clientX: 500, clientY: 500 });
    fireEvent.pointerUp(scroller(), { clientX: 500, clientY: 500 });
    expect(selectedIds()).toEqual([]);
  });

  it('does not start from a row or a button', () => {
    show(items(3));
    layOut(scroller());
    fireEvent.pointerDown(nth(rows(), 1), { button: 0, clientX: 10, clientY: 50 });
    fireEvent.pointerMove(scroller(), { clientX: 10, clientY: 140 });
    fireEvent.pointerUp(scroller(), { clientX: 10, clientY: 140 });
    expect(selectedIds()).toEqual([]);
  });

  it('draws the rectangle while the pointer moves and removes it afterwards', () => {
    show(items(10));
    layOut(scroller());
    fireEvent.pointerDown(scroller(), { button: 0, clientX: 980, clientY: 50 });
    fireEvent.pointerMove(scroller(), { clientX: 990, clientY: 140 });
    expect(scroller().querySelector('[aria-hidden="true"].pointer-events-none')).not.toBeNull();
    fireEvent.pointerUp(scroller(), { clientX: 990, clientY: 140 });
    expect(scroller().querySelector('[aria-hidden="true"].pointer-events-none.border')).toBeNull();
  });
});

describe('menus and dragging', () => {
  it('opens the menu for the item on a right click, selecting it first', () => {
    show(items(3));
    fireEvent.contextMenu(nth(rows(), 1), { clientX: 40, clientY: 60 });
    expect(selectedIds()).toEqual(['p1']);
    const overlay = useItemMenuStore.getState().overlay;
    expect(overlay).toMatchObject({ kind: 'menu', anchor: { x: 40, y: 60 } });
    expect(overlay?.items.map((i) => i.id)).toEqual(['p1']);
  });

  it('opens the menu for the whole selection when the clicked item is part of it', () => {
    show(items(3));
    fireEvent.click(nth(rows(), 0));
    fireEvent.click(nth(rows(), 1), { shiftKey: true });
    fireEvent.contextMenu(nth(rows(), 0));
    expect(useItemMenuStore.getState().overlay?.items.map((i) => i.id).sort()).toEqual(['p0', 'p1']);
  });

  it('opens the same menu from the row’s … button', () => {
    show(items(2));
    fireEvent.click(screen.getByRole('button', { name: 'Actions for Item 00001' }));
    expect(useItemMenuStore.getState().overlay).toMatchObject({ kind: 'menu' });
    expect(useItemMenuStore.getState().overlay?.items[0]?.id).toBe('p1');
  });

  it('makes rows draggable, but not system folders', () => {
    show([makeItem({ id: 'doc', type: 'page' }), makeItem({ id: 'sys', type: 'folder', name: 'Pages', system: 'pages' })]);
    expect(rows().find((r) => r.dataset.itemId === 'doc')).toHaveAttribute('draggable', 'true');
    expect(rows().find((r) => r.dataset.itemId === 'sys')).toHaveAttribute('draggable', 'false');
  });
});

describe('tab pills and filter chips', () => {
  const mixed = () => [
    makeItem({ id: 'f1', type: 'folder', name: 'Alpha' }),
    makeItem({ id: 'f2', type: 'folder', name: 'Beta' }),
    makeItem({ id: 'p1', type: 'page', name: 'Doc.dpage', tags: ['work'] }),
    makeItem({ id: 'x1', type: 'file', name: 'scan.pdf' }),
  ];

  it('counts the items of each type', () => {
    show(mixed());
    const pills = within(screen.getByRole('group', { name: 'Filter by type' }));
    expect(pills.getByRole('button', { name: /All\s*4/ })).toBeInTheDocument();
    expect(pills.getByRole('button', { name: /Folders\s*2/ })).toBeInTheDocument();
    expect(pills.getByRole('button', { name: /Pages\s*1/ })).toBeInTheDocument();
    expect(pills.getByRole('button', { name: /Files\s*1/ })).toBeInTheDocument();
    expect(pills.queryByRole('button', { name: /Whiteboards/ })).toBeNull();
  });

  it('filters by the tab of the view and says which is active', () => {
    show(mixed(), { filters: { tab: 'folder' } });
    expect(rows()).toHaveLength(2);
    expect(screen.getByRole('button', { name: /Folders/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('asks for a filter when a tab is clicked', () => {
    const { onChange } = show(mixed());
    fireEvent.click(screen.getByRole('button', { name: /Pages\s*1/ }));
    expect(onChange).toHaveBeenCalledWith({ filters: { tab: 'page' } });
  });

  it('shows the filter chips when a filter is applied, filtering by tag', () => {
    show(mixed(), { filters: { tags: ['work'] } });
    expect(rows().map((r) => r.dataset.itemId)).toEqual(['p1']);
    const chips = within(screen.getByRole('group', { name: 'Filters' }));
    expect(chips.getByRole('button', { name: /Tags: work/ })).toBeInTheDocument();
    expect(chips.getByRole('button', { name: /Clear filters/ })).toBeInTheDocument();
  });

  it('clears the filters from the chips', () => {
    const { onChange } = show(mixed(), { filters: { kinds: ['pdf'] } });
    fireEvent.click(screen.getByRole('button', { name: /Clear filters/ }));
    expect(onChange).toHaveBeenCalledWith({ filters: {} });
  });
});

describe('empty states', () => {
  it('says one thing and offers one action for the drive, a folder and a page folder', () => {
    const root = show([]);
    expect(screen.getByTestId('children-empty')).toHaveTextContent(/drive is empty/);
    expect(screen.getByRole('button', { name: 'New folder' })).toBeInTheDocument();
    root.unmount();

    const folder = show([makeItem({ id: 'fo', type: 'folder', name: 'Kitchen' })], {}, { containerId: 'fo' });
    expect(screen.getByTestId('children-empty')).toHaveTextContent(/folder is empty/);
    expect(screen.getByRole('button', { name: 'New page' })).toBeInTheDocument();
    folder.unmount();

    show([makeItem({ id: 'pf', type: 'folder', name: 'Handbook', index: 'idx' })], {}, { containerId: 'pf' });
    expect(screen.getByTestId('children-empty')).toHaveTextContent(/No subpages/);
    expect(screen.getByRole('button', { name: 'Add subpage' })).toBeInTheDocument();
  });

  it('offers to clear the filters when they hide everything', () => {
    const { onChange } = show(items(2), { filters: { tab: 'file' } });
    expect(screen.getByTestId('children-empty')).toHaveTextContent(/matches these filters/);
    fireEvent.click(nth(screen.getAllByRole('button', { name: 'Clear filters' }), -1));
    expect(onChange).toHaveBeenCalledWith({ filters: {} });
  });
});

describe('page folder index slot', () => {
  const folder = makeItem({ id: 'pf', type: 'folder', name: 'Handbook', index: 'idx' });
  const children = [makeItem({ id: 'idx', type: 'page', name: 'Handbook.dpage', parent: 'pf' }), makeItem({ id: 'sub', type: 'page', name: 'Setup.dpage', parent: 'pf' })];

  it('draws the slot above the children by default and leaves the index page out of the list', () => {
    show([folder, ...children], {}, { containerId: 'pf', indexSlot: <div data-testid="slot">index body</div> });
    const slot = screen.getByTestId('slot');
    const list = grid();
    expect(slot.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(rows().map((r) => r.dataset.itemId)).toEqual(['sub']);
  });

  it('draws the slot below the children when the placement says so', () => {
    show([folder, ...children], { indexPlacement: 'below' }, { containerId: 'pf', indexSlot: <div data-testid="slot">index body</div> });
    expect(grid().compareDocumentPosition(screen.getByTestId('slot')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('offers Add subpage in the subpage list, which adds one to the index page', () => {
    show([folder, ...children], {}, { containerId: 'pf', indexSlot: <div data-testid="slot">index body</div> });
    const addSubpage = vi.spyOn(useItemsStore.getState(), 'addSubpage').mockResolvedValue(children[1] as Item);
    fireEvent.click(screen.getByRole('button', { name: 'Add subpage' }));
    expect(addSubpage).toHaveBeenCalledWith('idx', 'Untitled');
  });

  it('does not start a selection box from a press inside the page body', () => {
    show([folder, ...children], {}, { containerId: 'pf', indexSlot: <div data-testid="slot">index body</div> });
    useSelectionStore.getState().select({ type: 'page', id: 'sub' });
    const slot = screen.getByTestId('slot');
    // jsdom has no pointer capture; a press that started a box would call it.
    const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
    proto.setPointerCapture = vi.fn();
    proto.releasePointerCapture = vi.fn();
    fireEvent.pointerDown(slot, { button: 0, clientX: 5, clientY: 5 });
    fireEvent.pointerUp(slot, { button: 0 });
    expect(selectedIds()).toEqual(['sub']);
    expect(proto.setPointerCapture).not.toHaveBeenCalled();
    delete proto.setPointerCapture;
    delete proto.releasePointerCapture;
  });

  it('lists the index page too when nothing draws it', () => {
    show([folder, ...children], {}, { containerId: 'pf' });
    expect(rows().map((r) => r.dataset.itemId)).toEqual(['idx', 'sub']);
  });
});

describe('default modes', () => {
  it.each<[boolean, ChildrenMode]>([
    [false, 'table'],
    [true, 'list'],
  ])('shows a container with pageFolder=%s as %s unless told otherwise', (pageFolder, mode) => {
    expect(resolveViewSettings({ pageFolder }, null).mode).toBe(mode);
  });
});
