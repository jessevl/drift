/**
 * @file relatedRowsStore.test.ts
 * @description Relation titles are not frozen for the session: `refresh` reads the titles of changed rows again (a renamed related row shows its new name), and a title older than the TTL is read again when a cell that shows it mounts, while the old one keeps showing meanwhile.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerRow } from '@/api/baseRowsApi';
import type { BaseDoc } from '@/items/bases/types';

const fetchRowsById = vi.fn();
vi.mock('@/api/baseRowsApi', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/baseRowsApi')>()), fetchRowsById: (...args: unknown[]) => fetchRowsById(...args) }));

const folderHandlers = new Map<string, () => void>();
const stopFolder = vi.fn();
vi.mock('@/api/itemsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/itemsApi')>()),
  subscribeToFolder: (topic: string, cb: () => void) => {
    folderHandlers.set(topic, cb);
    return stopFolder;
  },
  subscribeToReconnect: () => () => undefined,
}));

import { useBaseDocStore } from './baseDocStore';
import { TITLE_TTL_MS, useRelatedRowsStore, watchRelatedBase } from './relatedRowsStore';

function serverRow(id: string, name: string): ServerRow {
  return { id, order: 'a', parentRow: '', data: { f_name: name }, calc: {}, seq: 1, created: '', updated: '', createdBy: '', updatedBy: '', deleted: '' };
}

const doc = { primaryField: 'f_name', fields: { f_name: { id: 'f_name', name: 'Name', type: 'text', config: {} } } } as unknown as BaseDoc;

const titleOf = (id: string) => useRelatedRowsStore.getState().titles['b1']?.[id];

describe('relation titles', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    fetchRowsById.mockReset();
    useRelatedRowsStore.getState().reset();
    useBaseDocStore.setState({ docs: { b1: doc }, ensure: async () => undefined });
  });
  afterEach(() => vi.useRealTimers());

  it('re-reads a title that changed', async () => {
    fetchRowsById.mockResolvedValueOnce([serverRow('r1', 'Acme')]);
    useRelatedRowsStore.getState().request('b1', ['r1']);
    await vi.advanceTimersByTimeAsync(50);
    expect(titleOf('r1')).toBe('Acme');

    fetchRowsById.mockResolvedValueOnce([serverRow('r1', 'Acme Co')]);
    useRelatedRowsStore.getState().refresh('b1', ['r1']);
    await vi.advanceTimersByTimeAsync(50);
    expect(titleOf('r1')).toBe('Acme Co');
  });

  it('refreshes only titles it holds, and every one of them when many rows changed', async () => {
    fetchRowsById.mockResolvedValueOnce([serverRow('r1', 'A'), serverRow('r2', 'B')]);
    useRelatedRowsStore.getState().request('b1', ['r1', 'r2']);
    await vi.advanceTimersByTimeAsync(50);

    fetchRowsById.mockResolvedValue([]);
    useRelatedRowsStore.getState().refresh('b1', ['r9']);
    await vi.advanceTimersByTimeAsync(50);
    expect(fetchRowsById).toHaveBeenCalledTimes(1);

    fetchRowsById.mockResolvedValueOnce([serverRow('r1', 'A2'), serverRow('r2', 'B2')]);
    useRelatedRowsStore.getState().refresh('b1', null);
    await vi.advanceTimersByTimeAsync(50);
    expect(fetchRowsById).toHaveBeenLastCalledWith('b1', ['r1', 'r2']);
    expect(titleOf('r2')).toBe('B2');
  });

  it('asks again for a stale title when a cell mounts, and keeps showing the old one meanwhile', async () => {
    fetchRowsById.mockResolvedValueOnce([serverRow('r1', 'Acme')]);
    useRelatedRowsStore.getState().request('b1', ['r1']);
    await vi.advanceTimersByTimeAsync(50);

    useRelatedRowsStore.getState().request('b1', ['r1']);
    await vi.advanceTimersByTimeAsync(50);
    expect(fetchRowsById).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(TITLE_TTL_MS + 1000);
    fetchRowsById.mockResolvedValueOnce([serverRow('r1', 'Renamed')]);
    useRelatedRowsStore.getState().request('b1', ['r1']);
    expect(titleOf('r1')).toBe('Acme');
    await vi.advanceTimersByTimeAsync(50);
    expect(titleOf('r1')).toBe('Renamed');
  });

  it('re-reads at once when a base that is closed here announces rows, within the TTL', async () => {
    fetchRowsById.mockResolvedValueOnce([serverRow('r1', 'Acme')]);
    useRelatedRowsStore.getState().request('b1', ['r1']);
    await vi.advanceTimersByTimeAsync(50);
    const stop = watchRelatedBase('b1');
    const stopAgain = watchRelatedBase('b1');

    fetchRowsById.mockResolvedValueOnce([serverRow('r1', 'Acme Co')]);
    folderHandlers.get('base:b1')?.();
    await vi.advanceTimersByTimeAsync(50);
    expect(titleOf('r1')).toBe('Acme Co');

    // Two cells share one subscription, which ends with the last of them.
    stop();
    expect(stopFolder).not.toHaveBeenCalled();
    stopAgain();
    expect(stopFolder).toHaveBeenCalledTimes(1);
  });
});
