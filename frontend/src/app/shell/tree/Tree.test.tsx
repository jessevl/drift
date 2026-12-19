/**
 * @file Tree.test.tsx
 * @description Tests the Tree component: roles and attributes, the one tabbable row, label alignment, arrow keys moving focus and toggling, links for rows with a path and buttons for groups, a clicked row current before its route, the row's + and its long press.
 * Used by: Vitest.
 */
import { act, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { useDraftNameStore } from '@/stores/draftNameStore';
import { useDragStore } from '@/stores/dragStore';
import { useItemsStore } from '@/stores/itemsStore';
import { useItemMenuStore } from '@/stores/itemMenuStore';
import { useCreateSheetStore } from '@/stores/createSheetStore';
import { useRenameStore } from '@/stores/renameStore';
import { Tree } from './Tree';
import type { TreeRowData } from './treeKeys';

const push = vi.hoisted(() => vi.fn());
vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ history: { push } }) }));

function rows(onToggle = vi.fn()): TreeRowData[] {
  return [
    { key: 'a', depth: 0, label: 'Alpha', href: '/a', expanded: true, onToggle },
    { key: 'a1', depth: 1, label: 'Child', href: '/a1' },
    { key: 'g', depth: 0, label: 'Group', expanded: false, onToggle, count: 3 },
    { key: 'z', depth: 0, label: 'Zed', href: '/z', current: true },
  ];
}

describe('Tree', () => {
  it('is a tree of treeitems with levels, expansion state and the current row', () => {
    render(<Tree label="Test tree" rows={rows()} />);
    expect(screen.getByRole('tree', { name: 'Test tree' })).toBeInTheDocument();
    const items = screen.getAllByRole('treeitem');
    expect(items.map((i) => i.textContent)).toEqual(['Alpha', 'Child', 'Group3', 'Zed']);
    expect(items.map((i) => i.getAttribute('aria-level'))).toEqual(['1', '2', '1', '1']);
    expect(items[0]).toHaveAttribute('aria-expanded', 'true');
    expect(items[2]).toHaveAttribute('aria-expanded', 'false');
    expect(items[1]).not.toHaveAttribute('aria-expanded');
    expect(items[3]).toHaveAttribute('aria-current', 'page');
  });

  it('marks a page whose subpages are hidden: no chevron, the count in a pill with a tooltip and an accessible name', () => {
    const toggle = vi.fn();
    render(<Tree label="t" rows={[{ key: 'h', depth: 0, label: 'Handbook.dpages', href: '/h', hiddenSubpages: 12, onToggle: toggle }, { key: 'o', depth: 0, label: 'Other', href: '/o' }]} />);
    const mark = screen.getByRole('img', { name: '12 subpages, hidden in the sidebar' });
    expect(mark).toHaveAttribute('title', '12 subpages, hidden in the sidebar');
    expect(mark).toHaveTextContent('12');
    expect(screen.getAllByRole('treeitem')[0]).not.toHaveAttribute('aria-expanded');
    expect(document.querySelectorAll('button')).toHaveLength(0);
    expect(screen.getAllByTestId('hidden-subpages')).toHaveLength(1);
  });

  it('says "1 subpage" in the singular', () => {
    render(<Tree label="t" rows={[{ key: 'h', depth: 0, label: 'Handbook', href: '/h', hiddenSubpages: 1 }]} />);
    expect(screen.getByRole('img', { name: '1 subpage, hidden in the sidebar' })).toBeInTheDocument();
  });

  it('shows the title being typed on the page row, the index page of a page folder included', () => {
    const page = makeItem({ id: 'idx', type: 'page', name: 'Budget.dpages' });
    render(<Tree label="t" rows={[{ key: 'k', depth: 0, label: 'Budget.dpages', nameType: 'page', href: '/i/idx', item: page }]} />);
    expect(screen.getByRole('treeitem')).toHaveTextContent('Budget');
    act(() => useDraftNameStore.getState().set('idx', 'Budget plan.dpages'));
    expect(screen.getByRole('treeitem')).toHaveTextContent('Budget plan');
    act(() => useDraftNameStore.getState().clear('idx'));
    expect(screen.getByRole('treeitem')).not.toHaveTextContent('Budget plan');
  });

  it('names the rename field after the row as it is read: no native extension, a file\'s own kept', () => {
    const page = makeItem({ id: 'pg', type: 'page', name: 'Budget.dpage' });
    const file = makeItem({ id: 'f', type: 'file', name: 'Report.pdf' });
    render(<Tree label="t" rows={[{ key: 'pg', depth: 0, label: 'Budget.dpage', nameType: 'page', href: '/i/pg', item: page }, { key: 'f', depth: 0, label: 'Report.pdf', href: '/i/f', item: file }]} />);
    act(() => useRenameStore.getState().start('pg', 'tree'));
    expect(screen.getByRole('textbox', { name: 'Rename Budget' })).toHaveValue('Budget');
    act(() => useRenameStore.getState().start('f', 'tree'));
    expect(screen.getByRole('textbox', { name: 'Rename Report.pdf' })).toBeInTheDocument();
    act(() => useRenameStore.getState().stop());
  });

  it('makes only the current row tabbable (the first when none is current)', () => {
    const { rerender } = render(<Tree label="t" rows={rows()} />);
    expect(screen.getAllByRole('treeitem').map((i) => i.tabIndex)).toEqual([-1, -1, -1, 0]);
    rerender(<Tree label="t" rows={rows().map((r) => ({ ...r, current: false }))} />);
    expect(screen.getAllByRole('treeitem').map((i) => i.tabIndex)).toEqual([0, -1, -1, -1]);
  });

  it('lines labels up past the chevrons, leaving a root above every chevron flush', () => {
    // The chevron slot is a CSS variable (21 px, 44 px on touch), so the padding is the indent plus the slot.
    const slot = (px: number) => `calc(${px}px + var(--tree-chevron))`;
    const { rerender } = render(<Tree label="t" rows={rows()} />);
    expect(screen.getAllByRole('treeitem').map((i) => i.style.paddingLeft)).toEqual([slot(8), slot(24), slot(8), slot(8)]);
    // The drive: a root row with no chevron, its folders under it.
    rerender(<Tree label="t" rows={[{ key: 'root', depth: 0, label: 'Root', href: '/r' }, ...rows().map((r) => ({ ...r, depth: r.depth + 1 }))]} />);
    expect(screen.getAllByRole('treeitem').map((i) => i.style.paddingLeft)).toEqual(['8px', slot(8), slot(24), slot(8), slot(8)]);
  });

  it('draws rows with a path as links and groups as buttons', () => {
    render(<Tree label="t" rows={rows()} />);
    expect(screen.getByRole('treeitem', { name: 'Alpha' })).toHaveAttribute('href', '/a');
    expect(screen.getByRole('treeitem', { name: /Group/ }).tagName).toBe('BUTTON');
  });

  it('shows a clicked row current before the route changes, and changes the route after the next paint', () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'setTimeout'] });
    try {
      push.mockClear();
      const { rerender } = render(<Tree label="t" rows={rows()} />);
      const alpha = screen.getByRole('treeitem', { name: 'Alpha' });
      fireEvent.click(alpha);
      // The row answers in the click's own frame; the route's view has not been asked for yet.
      expect(alpha).toHaveAttribute('aria-current', 'page');
      expect(alpha).toHaveAttribute('tabindex', '0');
      expect(screen.getByRole('treeitem', { name: 'Zed' })).not.toHaveAttribute('aria-current');
      expect(push).not.toHaveBeenCalled();
      act(() => vi.advanceTimersToNextFrame());
      expect(push).not.toHaveBeenCalled();
      act(() => vi.runOnlyPendingTimers());
      expect(push).toHaveBeenCalledWith('/a');
      // The route moved: the rows say so themselves.
      rerender(<Tree label="t" rows={rows().map((row) => ({ ...row, current: row.key === 'a' }))} />);
      expect(screen.getByRole('treeitem', { name: 'Alpha' })).toHaveAttribute('aria-current', 'page');
      expect(screen.getByRole('treeitem', { name: 'Zed' })).not.toHaveAttribute('aria-current');
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives the current row back when the route did not change, and leaves modified clicks to the browser', () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'setTimeout'] });
    try {
      push.mockClear();
      render(<Tree label="t" rows={rows()} />);
      fireEvent.click(screen.getByRole('treeitem', { name: 'Alpha' }));
      act(() => {
        vi.advanceTimersToNextFrame();
        vi.runOnlyPendingTimers();
      });
      // A blocker held the push: the rows still say Zed, and so does the tree.
      expect(screen.getByRole('treeitem', { name: 'Zed' })).toHaveAttribute('aria-current', 'page');
      expect(screen.getByRole('treeitem', { name: 'Alpha' })).not.toHaveAttribute('aria-current');
      push.mockClear();
      // The browser's own handling (a new tab) is stopped after the tree has seen the click: jsdom cannot open documents.
      const stop = (event: Event) => event.preventDefault();
      document.addEventListener('click', stop);
      fireEvent.click(screen.getByRole('treeitem', { name: 'Child' }), { ctrlKey: true });
      document.removeEventListener('click', stop);
      expect(screen.getByRole('treeitem', { name: 'Child' })).not.toHaveAttribute('aria-current');
      act(() => {
        vi.advanceTimersToNextFrame();
        vi.runOnlyPendingTimers();
      });
      expect(push).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('warms what a row opens when the pointer enters or presses it', () => {
    const onWarm = vi.fn();
    render(<Tree label="t" rows={[{ key: 'k', depth: 0, label: 'Kids', href: '/i/k', onWarm }]} />);
    const row = screen.getByRole('treeitem', { name: 'Kids' });
    fireEvent.pointerEnter(row);
    fireEvent.pointerDown(row);
    expect(onWarm).toHaveBeenCalledTimes(2);
  });

  it('moves focus with the arrow keys, Home and End', () => {
    render(<Tree label="t" rows={rows()} />);
    const [alpha, child, group, zed] = screen.getAllByRole('treeitem');
    alpha?.focus();
    fireEvent.keyDown(alpha as HTMLElement, { key: 'ArrowDown' });
    expect(child).toHaveFocus();
    fireEvent.keyDown(child as HTMLElement, { key: 'ArrowLeft' });
    expect(alpha).toHaveFocus();
    fireEvent.keyDown(alpha as HTMLElement, { key: 'End' });
    expect(zed).toHaveFocus();
    fireEvent.keyDown(zed as HTMLElement, { key: 'Home' });
    expect(alpha).toHaveFocus();
    expect(group).not.toHaveFocus();
  });

  it('toggles with Right and Left, and with a click on the chevron', () => {
    const toggle = vi.fn();
    const { container } = render(<Tree label="t" rows={rows(toggle)} />);
    const [alpha, , group] = screen.getAllByRole('treeitem');

    group?.focus();
    fireEvent.keyDown(group as HTMLElement, { key: 'ArrowRight' }); // closed group: open
    alpha?.focus();
    fireEvent.keyDown(alpha as HTMLElement, { key: 'ArrowLeft' }); // open row: close
    expect(toggle).toHaveBeenCalledTimes(2);

    fireEvent.click(container.querySelectorAll('button[aria-hidden="true"]')[0] as HTMLElement);
    expect(toggle).toHaveBeenCalledTimes(3);
  });

  it('ignores keys while focus is outside the rows', () => {
    const toggle = vi.fn();
    const { container } = render(<Tree label="t" rows={rows(toggle)} />);
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.keyDown(container.querySelector('ul') as HTMLElement, { key: 'ArrowRight' });
    expect(toggle).not.toHaveBeenCalled();
  });
});

describe('Tree as a drop target', () => {
  const dropRows = (onHoverOpen = vi.fn()): TreeRowData[] => [
    { key: 'k', depth: 0, label: 'Kitchen', href: '/k', drop: { id: 'k', name: 'Kitchen', container: { id: 'k', type: 'folder', path: '/' }, onHoverOpen } },
    { key: 'plain', depth: 0, label: 'Plain', href: '/p' },
  ];
  const dragEvent = (type: 'dragOver' | 'drop', element: Element) => {
    const event = createEvent[type](element, { dataTransfer: { types: [], dropEffect: 'none' } });
    Object.defineProperties(event, { altKey: { value: false }, clientX: { value: 5 }, clientY: { value: 5 } });
    fireEvent(element, event);
  };

  it('highlights a folder row under a drag and moves the dragged items into it on a drop', async () => {
    const move = vi.spyOn(useItemsStore.getState(), 'moveItems').mockResolvedValue();
    render(<Tree label="t" rows={dropRows()} />);
    const kitchen = screen.getByRole('treeitem', { name: 'Kitchen' });
    act(() => useDragStore.getState().start([makeItem({ id: 'note', type: 'page', parent: '' })]));
    dragEvent('dragOver', kitchen);
    expect(kitchen.className).toContain('shadow-[0_0_0_2px_var(--coral)');
    dragEvent('drop', kitchen);
    await vi.waitFor(() => expect(move).toHaveBeenCalledWith(['note'], 'k'));
  });

  it('does not take drops on rows without a drop target', () => {
    const move = vi.spyOn(useItemsStore.getState(), 'moveItems').mockResolvedValue();
    render(<Tree label="t" rows={dropRows()} />);
    act(() => useDragStore.getState().start([makeItem({ id: 'note', type: 'page', parent: '' })]));
    dragEvent('drop', screen.getByRole('treeitem', { name: 'Plain' }));
    expect(move).not.toHaveBeenCalled();
    act(() => useDragStore.getState().end());
  });
});

describe('Tree item menu and drag', () => {
  const page = makeItem({ id: 'p1', type: 'page', name: 'Plan.dpage', parent: '' });
  const itemRows = (): TreeRowData[] => [{ key: 'p1', depth: 0, label: 'Plan', href: '/p1', item: page }];

  it('opens the item menu on right click and on Shift+F10 / the Menu key', () => {
    render(<Tree label="t" rows={itemRows()} />);
    const row = screen.getByRole('treeitem', { name: 'Plan' });
    fireEvent.contextMenu(row, { clientX: 10, clientY: 20 });
    expect(useItemMenuStore.getState().overlay).toMatchObject({ kind: 'menu', items: [page], anchor: { x: 10, y: 20 } });
    useItemMenuStore.getState().close();
    row.focus();
    fireEvent.keyDown(row, { key: 'F10', shiftKey: true });
    expect(useItemMenuStore.getState().overlay?.items).toEqual([page]);
    useItemMenuStore.getState().close();
    fireEvent.keyDown(row, { key: 'ContextMenu' });
    expect(useItemMenuStore.getState().overlay?.items).toEqual([page]);
    useItemMenuStore.getState().close();
  });

  it('makes rows with an item draggable', () => {
    render(<Tree label="t" rows={itemRows()} />);
    expect(screen.getByRole('treeitem', { name: 'Plan' })).toHaveAttribute('draggable', 'true');
  });
});

describe('Tree reordering', () => {
  const a = makeItem({ id: 'ra', type: 'page', name: 'A.dpage', parent: '' });
  const b = makeItem({ id: 'rb', type: 'page', name: 'B.dpage', parent: '' });
  const reorderRows = (onReorder = vi.fn(), onMove = vi.fn()): TreeRowData[] =>
    [a, b].map((item) => ({ key: item.id, depth: 0, label: item.name, href: `/${item.id}`, item, reorder: { siblingIds: ['ra', 'rb'], id: item.id, onReorder, onMove } }));

  it('moves a page with Alt+Arrow and offers Move up and Move down in its menu', () => {
    const onMove = vi.fn();
    render(<Tree label="t" rows={reorderRows(vi.fn(), onMove)} />);
    const row = screen.getByRole('treeitem', { name: 'B.dpage' });
    row.focus();
    fireEvent.keyDown(row, { key: 'ArrowUp', altKey: true });
    expect(onMove).toHaveBeenCalledWith('up');
    fireEvent.contextMenu(row, { clientX: 1, clientY: 2 });
    const extra = useItemMenuStore.getState().overlay?.extra ?? [];
    expect(extra.map((e) => [e.label, e.disabled])).toEqual([['Move up', false], ['Move down', true]]);
    useItemMenuStore.getState().close();
  });

  it('reorders when a sibling is dropped on the bottom edge of a row', () => {
    const onReorder = vi.fn();
    render(<Tree label="t" rows={reorderRows(onReorder)} />);
    const target = screen.getByRole('treeitem', { name: 'A.dpage' });
    target.getBoundingClientRect = () => ({ top: 0, height: 32, bottom: 32, left: 0, right: 100, width: 100, x: 0, y: 0, toJSON: () => ({}) });
    act(() => useDragStore.getState().start([b]));
    const drop = createEvent.drop(target, { dataTransfer: { types: [] } });
    // jsdom's drag events carry no pointer position.
    Object.defineProperty(drop, 'clientY', { value: 30 });
    fireEvent(target, drop);
    expect(onReorder).toHaveBeenCalledWith('rb', 'ra', 'after');
    act(() => useDragStore.getState().end());
  });
});


describe('Tree add inside', () => {
  const folder = makeItem({ id: 'tf', type: 'folder', name: 'Recipes', parent: '' });
  const page = makeItem({ id: 'tp', type: 'page', name: 'Plan.dpage', parent: '' });
  const board = makeItem({ id: 'tb', type: 'whiteboard', name: 'Sketch.dboard', parent: '' });
  const placeRows = (current: string): TreeRowData[] => [folder, page, board].map((item) => ({ key: item.id, depth: 0, label: item.name, href: `/${item.id}`, item, current: item.id === current }));

  it('gives rows that hold things a +, shown on the current row, and opens the chooser on that place', () => {
    useItemsStore.setState({ byId: { tf: folder, tp: page, tb: board }, childIds: { '': ['tf', 'tp', 'tb'] } });
    render(<Tree label="t" rows={placeRows('tp')} />);
    const adds = screen.getAllByTestId('tree-add');
    // The whiteboard holds nothing.
    expect(adds.map((button) => button.getAttribute('aria-label'))).toEqual(['Add inside Recipes', 'Add subpage to Plan']);
    expect(adds[0]?.className).toContain('opacity-0');
    expect(adds[1]?.className).not.toContain('opacity-0');
    fireEvent.click(adds[1] as HTMLElement);
    expect(useCreateSheetStore.getState()).toMatchObject({ open: true, preset: { kind: 'inside', pageId: 'tp' } });
    fireEvent.click(adds[0] as HTMLElement);
    expect(useCreateSheetStore.getState().preset).toMatchObject({ parent: 'tf' });
    useCreateSheetStore.getState().hide();
  });

  it("says a count's words instead of the bare number, and shows them as its tooltip", () => {
    render(<Tree label="Task views" rows={[{ key: 'today', depth: 0, label: 'Today', href: '/tasks/today', count: 42, countTitle: '28 due today, 14 overdue' }]} />);
    expect(screen.getByRole('treeitem', { name: 'Today, 28 due today, 14 overdue' })).toBeInTheDocument();
    expect(screen.getByTitle('28 due today, 14 overdue')).toHaveTextContent('42');
  });

  it('opens the row menu on a long press and swallows the click that follows', () => {
    vi.useFakeTimers();
    try {
      useItemsStore.setState({ byId: { tf: folder }, childIds: { '': ['tf'] } });
      render(<Tree label="t" rows={placeRows('')} />);
      const row = screen.getByRole('treeitem', { name: 'Recipes' });
      fireEvent.touchStart(row, { touches: [{ clientX: 30, clientY: 40 }] });
      act(() => vi.advanceTimersByTime(600));
      fireEvent.touchEnd(row);
      expect(useItemMenuStore.getState().overlay).toMatchObject({ kind: 'menu', items: [folder], anchor: { x: 30, y: 40 } });
      expect(useItemMenuStore.getState().overlay?.extra?.map((e) => e.label)).toEqual(['Add inside…']);
      const click = createEvent.click(row);
      fireEvent(row, click);
      expect(click.defaultPrevented).toBe(true);
      useItemMenuStore.getState().close();
    } finally {
      vi.useRealTimers();
    }
  });
});
