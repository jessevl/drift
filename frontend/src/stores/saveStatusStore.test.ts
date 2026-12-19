/**
 * @file saveStatusStore.test.ts
 * @description Tests the save status: saving, then saved, then quiet after its time; a new save cancels the fade; another item's save does not end this one.
 * Used by: Vitest.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SAVED_VISIBLE_MS, useSaveStatusStore } from './saveStatusStore';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  useSaveStatusStore.setState({ itemId: null, phase: 'idle', problem: null });
});

describe('saveStatusStore', () => {
  it('goes saving, saved, then idle after the visible time', () => {
    const { begin, done } = useSaveStatusStore.getState();
    begin('a');
    expect(useSaveStatusStore.getState().phase).toBe('saving');
    done('a');
    expect(useSaveStatusStore.getState().phase).toBe('saved');
    vi.advanceTimersByTime(SAVED_VISIBLE_MS + 1);
    expect(useSaveStatusStore.getState().phase).toBe('idle');
  });

  it('keeps "saving" when another save starts before the fade', () => {
    const { begin, done } = useSaveStatusStore.getState();
    begin('a');
    done('a');
    begin('a');
    vi.advanceTimersByTime(SAVED_VISIBLE_MS + 1);
    expect(useSaveStatusStore.getState().phase).toBe('saving');
  });

  it('ignores the end of a save of another item', () => {
    const { begin, done } = useSaveStatusStore.getState();
    begin('a');
    done('b');
    expect(useSaveStatusStore.getState().phase).toBe('saving');
  });

  it('keeps a failure with its words until the next save starts', () => {
    const { begin, fail } = useSaveStatusStore.getState();
    fail('a', 'Changed elsewhere');
    vi.advanceTimersByTime(SAVED_VISIBLE_MS + 1);
    expect(useSaveStatusStore.getState()).toMatchObject({ phase: 'failed', problem: 'Changed elsewhere' });
    begin('a');
    expect(useSaveStatusStore.getState()).toMatchObject({ phase: 'saving', problem: null });
  });

  it('clears only its own item', () => {
    const { fail, clear } = useSaveStatusStore.getState();
    fail('a');
    clear('b');
    expect(useSaveStatusStore.getState().phase).toBe('failed');
    clear('a');
    expect(useSaveStatusStore.getState()).toMatchObject({ phase: 'idle', problem: null });
  });
});
