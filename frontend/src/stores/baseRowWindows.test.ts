/**
 * @file baseRowWindows.test.ts
 * @description What a window of a large base keeps: a flat grid drops the pages far behind the scroll (its start moves so every row keeps its line), other views keep every page, and a window no view shows is dropped once more than a couple of such windows wait.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyBaseDoc, newViewDef, type BaseDoc, type BaseRow, type ViewDef } from '@/items/bases/types';

const queryRows = vi.fn();
vi.mock('@/api/baseRowsApi', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/baseRowsApi')>()), queryRows: (...args: unknown[]) => queryRows(...args) }));
vi.mock('@/sync/bases/baseRows', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/sync/bases/baseRows')>()),
  storeServerRows: async (_base: string, _ws: string, rows: { id: string }[]) => rows,
  trimRowCache: async () => undefined,
}));

import { useBaseDocStore } from './baseDocStore';
import { appendPage, flatGrid, IDLE_WINDOWS, WINDOW_MAX_ROWS, WindowHolders } from './baseRowWindows';
import { useBaseRowsStore, windowKey, WINDOW_PAGE, type RowWindow, type WindowRequest } from './baseRowsStore';

function rowsFrom(from: number, count: number, parentRow = ''): BaseRow[] {
  return Array.from({ length: count }, (_, i) => ({ id: `r${from + i}`, parentRow }) as BaseRow);
}

function docWith(type: 'grid' | 'kanban', groups = false): BaseDoc {
  const doc = emptyBaseDoc();
  const view: ViewDef = { ...newViewDef('v1', 'View', type), groups: groups ? [{ field: doc.primaryField, dir: 'asc' }] : [] };
  return { ...doc, views: { v1: view }, viewOrder: ['v1'] };
}

describe('appendPage', () => {
  it('keeps every row up to the cap', () => {
    expect(appendPage(rowsFrom(0, 200), 0, rowsFrom(200, 200), true)).toMatchObject({ start: 0, rows: { length: 400 } });
  });

  it('drops the oldest rows past the cap and moves the start by as many', () => {
    const next = appendPage(rowsFrom(0, WINDOW_MAX_ROWS), 0, rowsFrom(WINDOW_MAX_ROWS, 200), true);
    expect(next.rows).toHaveLength(WINDOW_MAX_ROWS);
    expect(next.start).toBe(200);
    expect(next.rows[0]?.id).toBe('r200'); // line 200 of the view is still rows[start - 200]
    expect(next.rows.at(-1)?.id).toBe(`r${WINDOW_MAX_ROWS + 199}`);
  });

  it('keeps everything when dropping is not allowed', () => {
    expect(appendPage(rowsFrom(0, WINDOW_MAX_ROWS), 0, rowsFrom(WINDOW_MAX_ROWS, 200), false).rows).toHaveLength(WINDOW_MAX_ROWS + 200);
  });
});

describe('flatGrid', () => {
  it('is a grid of flat rows, ungrouped or grouped by the server', () => {
    const v1 = { viewId: 'v1' };
    expect(flatGrid(docWith('grid'), v1, rowsFrom(0, 3))).toBe(true);
    expect(flatGrid(docWith('grid', true), v1, rowsFrom(0, 3))).toBe(false);
    expect(flatGrid(docWith('kanban'), v1, rowsFrom(0, 3))).toBe(false);
    expect(flatGrid(docWith('grid'), v1, rowsFrom(0, 3, 'rparent'))).toBe(false);
    expect(flatGrid(undefined, v1, [])).toBe(false);
  });

  it('lets a grid grouped by the server drop rows: it lays out the lines from the group counts', () => {
    const doc = docWith('grid', true);
    expect(flatGrid(doc, { viewId: 'v1', groupBy: [{ field: doc.primaryField }] }, rowsFrom(0, 3))).toBe(true);
  });
});

describe('WindowHolders', () => {
  it('drops rows only while every view that shows a window draws it from its start', () => {
    const h = new WindowHolders();
    expect(h.dropsBehind('b', 'k')).toBe(false);
    h.hold('b', 'k', true);
    expect(h.dropsBehind('b', 'k')).toBe(true);
    h.hold('b', 'k', false); // an embed of the same view
    expect(h.dropsBehind('b', 'k')).toBe(false);
    h.release('b', 'k', false);
    expect(h.dropsBehind('b', 'k')).toBe(true);
  });

  it('evicts the oldest windows no view shows beyond the idle allowance, per base', () => {
    const h = new WindowHolders();
    const keys = ['k1', 'k2', 'k3', 'k4'];
    for (const k of keys) h.hold('b', k, false);
    h.hold('other', 'k1', false);
    expect(h.release('other', 'k1', false)).toEqual([]);
    const evicted = keys.flatMap((k) => h.release('b', k, false));
    expect(evicted).toEqual(keys.slice(0, keys.length - IDLE_WINDOWS));
    // A window held again is no longer idle.
    h.hold('b', 'k3', false);
    h.hold('b', 'k5', false);
    expect(h.release('b', 'k5', false)).toEqual([]);
  });
});

describe('the store', () => {
  const request: WindowRequest = { viewId: 'v1' };
  const key = windowKey(request);
  const win = () => useBaseRowsStore.getState().bases['b1']?.windows[key];

  function seed(window: Partial<RowWindow>, extra: Record<string, RowWindow> = {}) {
    const base: RowWindow = { request, rows: rowsFrom(0, WINDOW_MAX_ROWS), start: 0, next: ['c'], total: 50_000, capped: false, status: 'ready', loadingMore: false, offline: false, ...window };
    useBaseRowsStore.setState({ bases: { b1: { workspace: 'w', status: 'ready', complete: false, rows: new Map(), rowCount: 50_000, windows: { [key]: base, ...extra } } } });
  }

  beforeEach(() => {
    queryRows.mockReset();
    useBaseRowsStore.getState().reset();
    useBaseDocStore.setState({ docs: { b1: docWith('grid') } });
  });

  it('a flat grid keeps at most WINDOW_MAX_ROWS rows as it pages on', async () => {
    seed({});
    await useBaseRowsStore.getState().holdWindow('b1', request, true);
    queryRows.mockResolvedValue({ rows: rowsFrom(WINDOW_MAX_ROWS, WINDOW_PAGE), next: ['d'], rowsEpoch: '' });
    await useBaseRowsStore.getState().loadMore('b1', request);
    expect(win()?.rows).toHaveLength(WINDOW_MAX_ROWS);
    expect(win()?.start).toBe(WINDOW_PAGE);
    expect(win()?.next).toEqual(['d']);
  });

  it('a window some view cannot draw from its start keeps every page', async () => {
    seed({});
    await useBaseRowsStore.getState().holdWindow('b1', request, false);
    queryRows.mockResolvedValue({ rows: rowsFrom(WINDOW_MAX_ROWS, WINDOW_PAGE), next: ['d'], rowsEpoch: '' });
    await useBaseRowsStore.getState().loadMore('b1', request);
    expect(win()?.rows).toHaveLength(WINDOW_MAX_ROWS + WINDOW_PAGE);
    expect(win()?.start).toBe(0);
  });

  it('drops windows no view shows beyond the idle allowance', async () => {
    const others = ['a', 'b', 'c'].map((search): WindowRequest => ({ viewId: 'v1', search }));
    const extra: Record<string, RowWindow> = {};
    for (const r of others) extra[windowKey(r)] = { request: r, rows: [], start: 0, next: null, total: 0, capped: false, status: 'ready', loadingMore: false, offline: false };
    seed({}, extra);
    for (const r of [request, ...others]) await useBaseRowsStore.getState().holdWindow('b1', r);
    for (const r of others) useBaseRowsStore.getState().releaseWindow('b1', r);
    const windows = useBaseRowsStore.getState().bases['b1']?.windows ?? {};
    expect(Object.keys(windows).sort()).toEqual([key, windowKey(others[1] as WindowRequest), windowKey(others[2] as WindowRequest)].sort());
  });
});
