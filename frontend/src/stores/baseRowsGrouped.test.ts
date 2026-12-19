/**
 * @file baseRowsGrouped.test.ts
 * @description A grouped grid of a windowed base: its window asks the server for the group order and, on the first page, the group counts it lays out; a jump keeps the group order; a change of groups is another window.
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
import { WINDOW_MAX_ROWS } from './baseRowWindows';
import { useBaseRowsStore, windowKey, WINDOW_PAGE, type WindowRequest } from './baseRowsStore';

const grouped: WindowRequest = { viewId: 'v1', groupBy: [{ field: 'f_stat', dir: 'asc' }] };
const groups = [
  { key: [null], count: 3 },
  { key: ['o_todo'], count: 9_000 },
];

function rowsFrom(from: number, count: number): BaseRow[] {
  return Array.from({ length: count }, (_, i) => ({ id: `r${from + i}`, parentRow: '' }) as BaseRow);
}

describe('grouped windows', () => {
  beforeEach(() => {
    queryRows.mockReset();
    queryRowWindow.mockReset();
    countRows.mockReset().mockResolvedValue({ count: 9_003, capped: false });
    useBaseRowsStore.setState({ bases: { b1: { workspace: 'w', status: 'ready', complete: false, rows: new Map(), rowCount: 9_003, windows: {} } } });
  });

  it('is another window than the same view without groups', () => {
    expect(windowKey(grouped)).not.toBe(windowKey({ viewId: 'v1' }));
    expect(windowKey({ viewId: 'v1', groupBy: [] })).toBe(windowKey({ viewId: 'v1' }));
  });

  it('asks for the group order and counts on the first page and keeps the order on a jump', async () => {
    queryRowWindow.mockResolvedValueOnce({ rows: rowsFrom(0, WINDOW_PAGE), next: ['c'], rowsEpoch: '', groups });
    await useBaseRowsStore.getState().ensureWindow('b1', grouped);
    expect(queryRows).not.toHaveBeenCalled();
    expect(queryRowWindow.mock.calls[0]?.[1]).toMatchObject({ groupBy: grouped.groupBy, groupCounts: true, limit: WINDOW_PAGE });
    const win = () => useBaseRowsStore.getState().bases['b1']?.windows[windowKey(grouped)];
    expect(win()?.groups).toEqual(groups);

    queryRowWindow.mockResolvedValueOnce({ rows: rowsFrom(5_000, WINDOW_PAGE), next: ['d'], rowsEpoch: '', groups: null });
    await useBaseRowsStore.getState().jumpTo('b1', grouped, 5_100);
    const sent = queryRowWindow.mock.calls[1]?.[1] as { groupBy?: unknown; groupCounts?: boolean; offset?: number };
    expect(sent.groupBy).toEqual(grouped.groupBy);
    expect(sent.groupCounts).toBeUndefined();
    expect(sent.offset).toBe(5_000);
    expect(win()?.groups).toEqual(groups); // the counts stay with the window
  });

  it('drops far rows only while the window has its group counts', async () => {
    const doc = emptyBaseDoc();
    const view = { ...newViewDef('v1', 'Grid'), groups: [{ field: 'f_stat', dir: 'asc' as const }] };
    useBaseDocStore.setState({ docs: { b1: { ...doc, views: { v1: view }, viewOrder: ['v1'] } } });
    const key = windowKey(grouped);
    const seed = (counts: typeof groups | null) =>
      useBaseRowsStore.setState({ bases: { b1: { workspace: 'w', status: 'ready', complete: false, rows: new Map(), rowCount: 9_003, windows: { [key]: { request: grouped, rows: rowsFrom(0, WINDOW_MAX_ROWS), start: 0, next: ['c'], total: 9_003, capped: false, status: 'ready', loadingMore: false, offline: false, groups: counts } } } } });
    queryRowWindow.mockResolvedValue({ rows: rowsFrom(WINDOW_MAX_ROWS, WINDOW_PAGE), next: ['d'], rowsEpoch: '', groups: null });
    void useBaseRowsStore.getState().holdWindow('b1', grouped, true);

    seed(groups);
    await useBaseRowsStore.getState().loadMore('b1', grouped);
    expect(useBaseRowsStore.getState().bases['b1']?.windows[key]?.start).toBe(WINDOW_PAGE);

    seed(null);
    await useBaseRowsStore.getState().loadMore('b1', grouped);
    expect(useBaseRowsStore.getState().bases['b1']?.windows[key]?.rows).toHaveLength(WINDOW_MAX_ROWS + WINDOW_PAGE);
    useBaseRowsStore.getState().releaseWindow('b1', grouped, true);
  });
});
