/**
 * @file stageStatsStore.test.ts
 * @description Tests that a listing publishes its whole count (the "All" pill) next to what it shows, and that clearing forgets it.
 * Used by: Vitest.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { useStageStatsStore } from './stageStatsStore';

describe('stageStatsStore', () => {
  beforeEach(() => useStageStatsStore.getState().clear());

  it('keeps the folder total apart from the filtered count', () => {
    useStageStatsStore.getState().publish({ count: 3, hasMore: false, size: 10, total: 13 });
    expect(useStageStatsStore.getState()).toMatchObject({ count: 3, total: 13 });
    useStageStatsStore.getState().publish({ count: 14, hasMore: false, size: 10, total: 14 });
    expect(useStageStatsStore.getState().total).toBe(14);
    useStageStatsStore.getState().clear();
    expect(useStageStatsStore.getState().total).toBeNull();
  });
});
