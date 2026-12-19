/**
 * @file baseRowsTree.test.ts
 * @description A grid with sub-rows over a windowed base: its window asks the server for the tree order with the collapsed rows (and counts with them), keeps each row's place in the tree across pages and jumps, drops far rows like a flat grid, and a window with other collapsed rows starts where the open one does.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyBaseDoc, newViewDef, type BaseRow } from '@/items/bases/types';

const queryRows = vi.fn();
const queryRowWindow = vi.fn();
const countRows = vi.fn();
vi.mock('@/api/baseRowsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/baseRowsApi')>()),
  queryRows: (...args: unknown[]) => queryRows(...args),
  queryRowWindow: (...args: unknown[]) => queryRowWindow(...args),
  countRows: (...args: unknown[]) => countRows(...args),
}));
vi.mock('@/sync/bases/baseRows', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/sync/bases/baseRows')>()),
  storeServerRows: async (_base: string, _ws: string, rows: { id: string }[]) => rows,
  trimRowCache: async () => undefined,
}));

import { useBaseDocStore } from './baseDocStore';
import { flatGrid, WINDOW_MAX_ROWS, withTreePage } from './baseRowWindows';
import { useBaseRowsStore, windowKey, WINDOW_PAGE, type WindowRequest } from './baseRowsStore';

const tree: WindowRequest = { viewId: 'v1', tree: { collapsed: [] } };

function rowsFrom(from: number, count: number): BaseRow[] {
  return Array.from({ length: count }, (_, i) => ({ id: `r${from + i}`, parentRow: (from + i) % 2 === 1 ? `r${from + i - 1}` : '' }) as BaseRow);
}
const pageOf = (from: number, count: number, next: unknown[] | null) => ({
  rows: rowsFrom(from, count),
  next,
  rowsEpoch: '',
  groups: null,
  tree: { depth: rowsFrom(from, count).map((r) => (r.parentRow ? 1 : 0)), hasChildren: rowsFrom(from, count).map((r) => !r.parentRow) },
});
const win = (request: WindowRequest) => useBaseRowsStore.getState().bases['b1']?.windows[windowKey(request)];

describe('tree windows', () => {
  beforeEach(() => {
    queryRows.mockReset();
    queryRowWindow.mockReset();
    countRows.mockReset().mockResolvedValue({ count: 9_000, capped: false });
    const doc = emptyBaseDoc();
    useBaseDocStore.setState({ docs: { b1: { ...doc, views: { v1: newViewDef('v1', 'Grid') }, viewOrder: ['v1'] } } });
    useBaseRowsStore.setState({ bases: { b1: { workspace: 'w', status: 'ready', complete: false, rows: new Map(), rowCount: 9_000, windows: {} } } });
  });

  it('is another window per set of collapsed rows, in any order', () => {
    expect(windowKey(tree)).not.toBe(windowKey({ viewId: 'v1' }));
    expect(windowKey({ viewId: 'v1', tree: { collapsed: ['a', 'b'] } })).toBe(windowKey({ viewId: 'v1', tree: { collapsed: ['b', 'a'] } }));
    expect(windowKey({ viewId: 'v1', tree: { collapsed: ['a'] } })).not.toBe(windowKey(tree));
  });

  it('asks for the tree order with the collapsed rows and keeps the places of the rows', async () => {
    const collapsed: WindowRequest = { viewId: 'v1', tree: { collapsed: ['r4', 'r2'] } };
    queryRowWindow.mockResolvedValueOnce(pageOf(0, WINDOW_PAGE, ['k']));
    await useBaseRowsStore.getState().ensureWindow('b1', collapsed);
    expect(queryRows).not.toHaveBeenCalled();
    expect(queryRowWindow.mock.calls[0]?.[1]).toMatchObject({ tree: true, collapsed: ['r2', 'r4'], limit: WINDOW_PAGE });
    expect(countRows.mock.calls[0]?.[1]).toMatchObject({ tree: true, collapsed: ['r2', 'r4'] });
    expect(win(collapsed)?.tree?.['r1']).toEqual({ depth: 1, hasChildren: false });
    expect(win(collapsed)?.tree?.['r0']).toEqual({ depth: 0, hasChildren: true });

    queryRowWindow.mockResolvedValueOnce(pageOf(5_000, WINDOW_PAGE, ['l']));
    await useBaseRowsStore.getState().jumpTo('b1', collapsed, 5_100);
    expect(queryRowWindow.mock.calls[1]?.[1]).toMatchObject({ tree: true, offset: 5_000 });
    expect(win(collapsed)?.tree?.['r0']).toBeUndefined();
    expect(win(collapsed)?.tree?.['r5001']).toEqual({ depth: 1, hasChildren: false });

    // Collapsing another row opens a window that starts where this one is.
    const more: WindowRequest = { viewId: 'v1', tree: { collapsed: ['r4', 'r2', 'r5000'] } };
    queryRowWindow.mockResolvedValueOnce(pageOf(5_000, WINDOW_PAGE, ['m']));
    await useBaseRowsStore.getState().ensureWindow('b1', more);
    expect(queryRowWindow.mock.calls[2]?.[1]).toMatchObject({ offset: 5_000 });
    expect(win(more)?.start).toBe(5_000);
  });

  it('drops far rows of a tree the server reads, with their places', async () => {
    const key = windowKey(tree);
    const first = pageOf(0, WINDOW_MAX_ROWS, ['c']);
    useBaseRowsStore.setState({
      bases: { b1: { workspace: 'w', status: 'ready', complete: false, rows: new Map(), rowCount: 9_000, windows: { [key]: { request: tree, rows: first.rows, start: 0, next: ['c'], total: 9_000, capped: false, status: 'ready', loadingMore: false, offline: false, groups: null, tree: withTreePage(null, first.rows, first.tree, first.rows) } } } },
    });
    queryRowWindow.mockResolvedValueOnce(pageOf(WINDOW_MAX_ROWS, WINDOW_PAGE, ['d']));
    void useBaseRowsStore.getState().holdWindow('b1', tree, true);
    await useBaseRowsStore.getState().loadMore('b1', tree);
    const w = win(tree);
    expect(w?.start).toBe(WINDOW_PAGE);
    expect(w?.tree?.['r0']).toBeUndefined();
    expect(w?.tree?.[`r${WINDOW_MAX_ROWS + 1}`]).toEqual({ depth: 1, hasChildren: false });
    useBaseRowsStore.getState().releaseWindow('b1', tree, true);
  });
});

describe('flatGrid and withTreePage', () => {
  it('lets a tree the server reads drop rows behind, and keeps places of kept rows only', () => {
    const doc = useBaseDocStore.getState().docs['b1'];
    const rows = rowsFrom(0, 4);
    expect(flatGrid(doc, tree, rows)).toBe(false);
    expect(flatGrid(doc, tree, rows, true)).toBe(true);
    expect(withTreePage(null, rows, null, rows)).toBeNull();
    const places = withTreePage({ old: { depth: 3, hasChildren: false } }, rows.slice(0, 2), { depth: [0, 1], hasChildren: [true, false] }, rows.slice(1, 2));
    expect(places).toEqual({ r1: { depth: 1, hasChildren: false } });
  });
});
