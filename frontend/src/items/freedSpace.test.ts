/**
 * @file freedSpace.test.ts
 * @description Tests following the space after a permanent deletion: it asks until nothing is being cleared, tells the workspace store, survives a failed request, gives up in the end, and starts over for the next deletion.
 * Used by: Vitest.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StorageReport } from '@/api/storageApi';
import { useWorkspaceStore } from '@/stores/workspaceStore';

const fetchStorage = vi.fn();
vi.mock('@/api/storageApi', () => ({ fetchStorage: (...args: unknown[]) => fetchStorage(...args) }));

const { followFreedSpace } = await import('./freedSpace');

const report = (used: number, clearing: number) => ({ used, clearing: { kind: 'clearing', count: 1, bytes: clearing } }) as StorageReport;
const workspace = { id: 'w', name: 'Team', owner: 'u', isPersonal: false, storageUsed: 900, rootCount: 0, role: 'owner' as const };

beforeEach(() => {
  vi.useFakeTimers();
  fetchStorage.mockReset();
  useWorkspaceStore.setState({ workspaces: [workspace], currentWorkspaceId: 'w', currentWorkspace: workspace });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('followFreedSpace', () => {
  it('asks until nothing is being cleared, and keeps the used space of the workspace up to date', async () => {
    fetchStorage.mockResolvedValueOnce(report(900, 800)).mockRejectedValueOnce(new Error('offline')).mockResolvedValue(report(100, 0));
    const seen: number[] = [];
    followFreedSpace('w', (r) => seen.push(r.used));
    expect(fetchStorage).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(useWorkspaceStore.getState().currentWorkspace?.storageUsed).toBe(900);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchStorage).toHaveBeenCalledTimes(3);
    expect(seen).toEqual([900, 100]);
    expect(useWorkspaceStore.getState().currentWorkspace?.storageUsed).toBe(100);
    expect(useWorkspaceStore.getState().workspaces[0]?.storageUsed).toBe(100);
  });

  it('gives up after a while when something keeps waiting', async () => {
    fetchStorage.mockResolvedValue(report(900, 800));
    followFreedSpace('w');
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(fetchStorage).toHaveBeenCalledTimes(9);
  });

  it('starts over when something else is deleted for good', async () => {
    fetchStorage.mockResolvedValue(report(900, 800));
    const first = vi.fn();
    followFreedSpace('w', first);
    followFreedSpace('w');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(fetchStorage).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });
});
