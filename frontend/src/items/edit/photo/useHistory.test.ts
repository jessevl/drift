/**
 * @file useHistory.test.ts
 * @description The undo history: a drag is one step, a click is one step, undo during a drag settles it first, and a new change clears redo.
 */
import { describe, expect, it } from 'vitest';
import { historyReducer, type HistoryState } from './useHistory';

const start: HistoryState<number> = { past: [], present: 0, future: [], gesture: null };

describe('historyReducer', () => {
  it('makes one step of a drag', () => {
    let s = historyReducer(start, { type: 'set', value: 1, transient: true });
    s = historyReducer(s, { type: 'set', value: 2, transient: true });
    s = historyReducer(s, { type: 'set', value: 3, transient: true });
    s = historyReducer(s, { type: 'commit' });
    expect(s.past).toEqual([0]);
    expect(s.present).toBe(3);
    s = historyReducer(s, { type: 'undo' });
    expect(s.present).toBe(0);
    s = historyReducer(s, { type: 'redo' });
    expect(s.present).toBe(3);
  });

  it('settles a drag in progress before undoing it', () => {
    let s = historyReducer(start, { type: 'set', value: 5, transient: false });
    s = historyReducer(s, { type: 'set', value: 6, transient: true });
    s = historyReducer(s, { type: 'undo' });
    expect(s.present).toBe(5);
    expect(s.future).toEqual([6]);
  });

  it('clears redo on a new change and ignores empty gestures', () => {
    let s = historyReducer(start, { type: 'set', value: 1, transient: false });
    s = historyReducer(s, { type: 'undo' });
    s = historyReducer(s, { type: 'set', value: 2, transient: false });
    expect(s.future).toEqual([]);
    const idle = historyReducer(s, { type: 'commit' });
    expect(idle).toBe(s);
  });
});
