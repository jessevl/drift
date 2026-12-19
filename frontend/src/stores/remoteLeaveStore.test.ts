/**
 * @file remoteLeaveStore.test.ts
 * @description A task completed elsewhere holds its struck row, folds it, then is dropped; a drop ends it at once.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LEAVE_FOLD_MS, LEAVE_HOLD_MS, useRemoteLeaveStore } from './remoteLeaveStore';

describe('remoteLeaveStore', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useRemoteLeaveStore.setState({ byTask: {} });
  });
  afterEach(() => vi.useRealTimers());

  it('holds, folds, then lets the row go', () => {
    useRemoteLeaveStore.getState().leave('t1');
    expect(useRemoteLeaveStore.getState().byTask.t1).toBe('holding');
    vi.advanceTimersByTime(LEAVE_HOLD_MS);
    expect(useRemoteLeaveStore.getState().byTask.t1).toBe('folding');
    vi.advanceTimersByTime(LEAVE_FOLD_MS);
    expect(useRemoteLeaveStore.getState().byTask.t1).toBeUndefined();
  });

  it('a drop ends the leave and its timers', () => {
    useRemoteLeaveStore.getState().leave('t1');
    useRemoteLeaveStore.getState().drop('t1');
    expect(useRemoteLeaveStore.getState().byTask.t1).toBeUndefined();
    vi.advanceTimersByTime(LEAVE_HOLD_MS);
    expect(useRemoteLeaveStore.getState().byTask.t1).toBeUndefined();
  });
});
