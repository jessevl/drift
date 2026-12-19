/**
 * @file treeRows.test.tsx
 * @description Tests the tree rows built from the drive and wiki trees, the keyboard rules of the tree, and which wiki nodes open to show the current page.
 * Used by: Vitest.
 */
import { describe, expect, it, vi } from 'vitest';
import { treeSnapshot } from '@/test-utils/items';
import { driveTree } from '@/stores/selectors/tree';
import { wikiTree } from '@/stores/selectors/wiki';
import { nextFocusIndex, type TreeRowData } from './treeKeys';
import { driveRows, folderHref, itemHref, wikiAncestorKeys, wikiRows } from './treeRows';

const wiki = treeSnapshot({
  Handbook: { index: 'h-index', children: { 'h-index': { name: 'Handbook.dpage' }, Setup: {}, Deep: { index: 'd-index', children: { 'd-index': { name: 'Deep.dpage' }, Leaf: {} } } } },
  Projects: { children: { Alpha: {} } },
});

describe('driveRows as drop targets', () => {
  const snapshot = treeSnapshot({ work: { children: { plans: { type: 'folder' } } } });

  it('makes every folder row accept dropped items, with the rules’ container and the hover-to-open toggle', () => {
    const onToggle = vi.fn();
    const rows = driveRows(driveTree(snapshot, new Set(['work'])), null, onToggle);
    const plans = rows.find((r) => r.key === 'plans');
    expect(plans?.drop).toMatchObject({ id: 'plans', name: 'plans', container: { id: 'plans', type: 'folder', path: '/work/' } });
    // Resting on a folder for a moment opens it.
    rows.find((r) => r.key === 'work')?.drop?.onHoverOpen?.();
    expect(onToggle).toHaveBeenCalledWith(expect.objectContaining({ id: 'work' }), true);
  });
});

describe('driveRows', () => {
  const snapshot = treeSnapshot({ work: { fields: { lazyCount: 1 }, children: { plans: { type: 'folder', children: { x: { type: 'folder' } } } } }, empty: { type: 'folder' } });

  it('draws folders with links, leaves without a toggle and the current folder marked', () => {
    const rows = driveRows(driveTree(snapshot, new Set(['work'])), 'plans', vi.fn());
    expect(rows.map((r) => [r.key, r.depth, r.expanded, r.current])).toEqual([
      ['empty', 0, undefined, false],
      ['work', 0, true, false],
      ['plans', 1, false, true],
    ]);
    expect(rows[1]?.href).toBe(folderHref('work'));
    expect(rows[1]?.label).toBe('work');
  });

  it('asks to open a closed folder and to close an open one', () => {
    const toggle = vi.fn();
    const rows = driveRows(driveTree(snapshot, new Set(['work'])), null, toggle);
    rows[1]?.onToggle?.();
    rows[2]?.onToggle?.();
    expect(toggle.mock.calls.map(([folder, open]) => [folder.id, open])).toEqual([['work', false], ['plans', true]]);
  });
});

describe('wikiRows', () => {
  it('shows closed nodes as one row and open nodes with their children', () => {
    const nodes = wikiTree(wiki);
    const closed = wikiRows(nodes, new Set(), null, vi.fn());
    expect(closed.map((r) => r.key)).toEqual(['Handbook', 'Projects']);
    expect(closed.map((r) => r.expanded)).toEqual([false, false]);

    const open = wikiRows(nodes, new Set(['Handbook', 'Deep']), null, vi.fn());
    expect(open.map((r) => [r.key, r.depth])).toEqual([['Handbook', 0], ['Deep', 1], ['Leaf', 2], ['Setup', 1], ['Projects', 0]]);
  });

  it('lets pages be reordered among their siblings, with Move up and Move down stepping to the neighbour', () => {
    const reorder = vi.fn();
    const rows = wikiRows(wikiTree(wiki), new Set(), null, vi.fn(), reorder);
    expect(rows[0]?.reorder?.siblingIds).toEqual(['Handbook', 'Projects']);
    rows[0]?.reorder?.onMove('down');
    expect(reorder).toHaveBeenCalledWith(['Handbook', 'Projects'], 'Handbook', 'Projects', 'after');
    rows[0]?.reorder?.onMove('up');
    expect(reorder).toHaveBeenCalledTimes(1);
  });

  it('opens a page folder on its index page and a group on its folder', () => {
    const rows = wikiRows(wikiTree(wiki), new Set(), null, vi.fn());
    expect(rows[0]).toMatchObject({ href: itemHref('h-index'), label: 'Handbook.dpages' });
    expect(rows[1]).toMatchObject({ href: folderHref('Projects') });
  });

  it('carries the item for the menu, drags a page folder as its folder, and folders and plain pages take drops', () => {
    const rows = wikiRows(wikiTree(wiki), new Set(['Handbook']), null, vi.fn());
    const handbook = rows.find((r) => r.key === 'Handbook');
    expect(handbook?.item?.id).toBe('h-index');
    expect(handbook?.dragItem?.id).toBe('Handbook');
    expect(handbook?.drop).toMatchObject({ id: 'Handbook' });
    const setup = rows.find((r) => r.key === 'Setup');
    expect(setup?.item?.id).toBe('Setup');
    expect(setup?.drop).toMatchObject({ id: 'Setup', promotePage: true });
    expect(handbook?.drop?.promotePage).toBeUndefined();
  });

  it('marks the current page, or the page folder whose index is open', () => {
    const rows = wikiRows(wikiTree(wiki), new Set(['Handbook']), 'h-index', vi.fn());
    expect(rows.filter((r) => r.current).map((r) => r.key)).toEqual(['Handbook']);
    expect(wikiRows(wikiTree(wiki), new Set(['Handbook']), 'Setup', vi.fn()).filter((r) => r.current).map((r) => r.key)).toEqual(['Setup']);
  });

  describe('a page folder that hides its subpages', () => {
    const hiddenWiki = treeSnapshot({
      Handbook: { index: 'h-index', fields: { viewSettings: { hideSubpagesInTree: true } }, children: { 'h-index': { name: 'Handbook.dpage' }, Setup: {}, Deep: { index: 'd-index', children: { 'd-index': { name: 'Deep.dpage' }, Leaf: {} } } } },
      Projects: { children: { Alpha: {} } },
    });

    it('is a leaf with a count of its subpages, even when its key is expanded, and its children are not rows', () => {
      const rows = wikiRows(wikiTree(hiddenWiki), new Set(['Handbook']), null, vi.fn());
      expect(rows.map((r) => r.key)).toEqual(['Handbook', 'Projects']);
      expect(rows[0]).toMatchObject({ expanded: undefined, hiddenSubpages: 2 });
      expect(rows[1]?.hiddenSubpages).toBeUndefined();
    });

    it('marks it current while one of its subpages, at any depth, is open', () => {
      for (const open of ['h-index', 'Setup', 'Leaf']) {
        expect(wikiRows(wikiTree(hiddenWiki), new Set(), open, vi.fn()).filter((r) => r.current).map((r) => r.key)).toEqual(['Handbook']);
      }
    });

    it('still takes dropped pages, without opening on hover', () => {
      const row = wikiRows(wikiTree(hiddenWiki), new Set(), null, vi.fn())[0];
      expect(row?.drop).toMatchObject({ id: 'Handbook' });
      expect(row?.drop?.onHoverOpen).toBeUndefined();
    });
  });

  it('lists the ancestors to open for a page', () => {
    const nodes = wikiTree(wiki);
    expect(wikiAncestorKeys(nodes, 'Leaf')).toEqual(['Handbook', 'Deep']);
    expect(wikiAncestorKeys(nodes, 'Setup')).toEqual(['Handbook']);
    expect(wikiAncestorKeys(nodes, 'Alpha')).toEqual(['Projects']);
    expect(wikiAncestorKeys(nodes, 'Handbook')).toEqual([]);
    expect(wikiAncestorKeys(nodes, 'nowhere')).toEqual([]);
  });
});

describe('nextFocusIndex', () => {
  const rows: TreeRowData[] = [
    { key: 'a', depth: 0, label: 'A', expanded: true },
    { key: 'a1', depth: 1, label: 'A1' },
    { key: 'a2', depth: 1, label: 'A2', expanded: false },
    { key: 'b', depth: 0, label: 'B', expanded: false },
  ];

  it('moves down and up, stopping at the ends, and jumps with Home and End', () => {
    expect(nextFocusIndex(rows, 0, 'ArrowDown')).toEqual({ focus: 1, toggle: null });
    expect(nextFocusIndex(rows, 3, 'ArrowDown')).toEqual({ focus: 3, toggle: null });
    expect(nextFocusIndex(rows, 0, 'ArrowUp')).toEqual({ focus: 0, toggle: null });
    expect(nextFocusIndex(rows, 2, 'Home')).toEqual({ focus: 0, toggle: null });
    expect(nextFocusIndex(rows, 1, 'End')).toEqual({ focus: 3, toggle: null });
  });

  it('opens a closed row on Right and moves into an open one', () => {
    expect(nextFocusIndex(rows, 3, 'ArrowRight')).toEqual({ focus: null, toggle: 'expand' });
    expect(nextFocusIndex(rows, 0, 'ArrowRight')).toEqual({ focus: 1, toggle: null });
    expect(nextFocusIndex(rows, 1, 'ArrowRight')).toEqual({ focus: null, toggle: null });
  });

  it('closes an open row on Left and otherwise goes to the parent', () => {
    expect(nextFocusIndex(rows, 0, 'ArrowLeft')).toEqual({ focus: null, toggle: 'collapse' });
    expect(nextFocusIndex(rows, 2, 'ArrowLeft')).toEqual({ focus: 0, toggle: null });
    expect(nextFocusIndex(rows, 3, 'ArrowLeft')).toEqual({ focus: null, toggle: null });
  });

  it('ignores other keys and unknown rows', () => {
    expect(nextFocusIndex(rows, 0, 'a')).toEqual({ focus: null, toggle: null });
    expect(nextFocusIndex(rows, 9, 'ArrowDown')).toEqual({ focus: null, toggle: null });
  });
});
