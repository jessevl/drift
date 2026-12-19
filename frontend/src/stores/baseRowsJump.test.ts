/**
 * @file baseRowsJump.test.ts
 * @description A windowed base moves its window to an offset instead of paging through every row before it: a line just past the loaded rows reads the next page by cursor, a far line reads the page at that offset, and a line already loaded reads nothing.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BaseRow } from '@/items/bases/types';

const queryRows = vi.fn();
vi.mock('@/api/baseRowsApi', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/baseRowsApi')>()), queryRows: (...args: unknown[]) => queryRows(...args) }));
vi.mock('@/sync/bases/baseRows', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/sync/bases/baseRows')>()),
  storeServerRows: async (_base: string, _ws: string, rows: { id: string }[]) => rows,
  trimRowCache: async () => undefined,
}));

import { useBaseRowsStore, windowKey, WINDOW_PAGE, type RowWindow, type WindowRequest } from './baseRowsStore';

const request: WindowRequest = { viewId: 'v1' };
const key = windowKey(request);

function rowsFrom(from: number, count: number): BaseRow[] {
  return Array.from({ length: count }, (_, i) => ({ id: `r${from + i}` }) as BaseRow);
}

function seed(window: Partial<RowWindow>) {
  const base: RowWindow = { request, rows: rowsFrom(0, WINDOW_PAGE), start: 0, next: ['c'], total: 50_000, capped: false, status: 'ready', loadingMore: false, offline: false, ...window };
  useBaseRowsStore.setState({ bases: { b1: { workspace: 'w', status: 'ready', complete: false, rows: new Map(), rowCount: 50_000, windows: { [key]: base } } } });
}

const win = () => useBaseRowsStore.getState().bases['b1']?.windows[key];

describe('jumpTo', () => {
  beforeEach(() => {
    queryRows.mockReset();
  });

  it('reads the page at that offset for a far line and moves the window', async () => {
    seed({});
    queryRows.mockResolvedValue({ rows: rowsFrom(30_000, WINDOW_PAGE), next: ['d'], rowsEpoch: '' });
    await useBaseRowsStore.getState().jumpTo('b1', request, 30_100);
    expect(queryRows).toHaveBeenCalledTimes(1);
    const sent = queryRows.mock.calls[0]?.[1] as { offset?: number; after?: unknown[]; limit?: number };
    expect(sent.offset).toBe(30_000);
    expect(sent.after).toBeUndefined();
    expect(win()?.start).toBe(30_000);
    expect(win()?.rows[0]?.id).toBe('r30000');
    expect(win()?.next).toEqual(['d']);
  });

  it('continues by cursor for a line just past the loaded rows', async () => {
    seed({});
    queryRows.mockResolvedValue({ rows: rowsFrom(WINDOW_PAGE, WINDOW_PAGE), next: ['d'], rowsEpoch: '' });
    await useBaseRowsStore.getState().jumpTo('b1', request, WINDOW_PAGE + 20);
    const sent = queryRows.mock.calls[0]?.[1] as { offset?: number; after?: unknown[] };
    expect(sent.after).toEqual(['c']);
    expect(sent.offset).toBeUndefined();
    expect(win()?.start).toBe(0);
    expect(win()?.rows).toHaveLength(WINDOW_PAGE * 2);
  });

  it('reads nothing for a line that is loaded, and goes back to the top with offset 0', async () => {
    seed({ start: 1000, rows: rowsFrom(1000, WINDOW_PAGE) });
    await useBaseRowsStore.getState().jumpTo('b1', request, 1100);
    expect(queryRows).not.toHaveBeenCalled();
    queryRows.mockResolvedValue({ rows: rowsFrom(0, WINDOW_PAGE), next: ['c'], rowsEpoch: '' });
    await useBaseRowsStore.getState().jumpTo('b1', request, 10);
    expect(win()?.start).toBe(0);
    expect(win()?.rows[0]?.id).toBe('r0');
  });

  it('keeps the window and reports the error when the read fails', async () => {
    seed({});
    queryRows.mockRejectedValue(new Error('boom'));
    await useBaseRowsStore.getState().jumpTo('b1', request, 40_000);
    expect(win()?.start).toBe(0);
    expect(win()?.loadingMore).toBe(false);
    expect(win()?.error).toBe('boom');
  });
});
