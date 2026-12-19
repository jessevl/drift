/**
 * @file useHistory.ts
 * @description Undo and redo of the recipe, one step per gesture: a slider drag changes the recipe many times but becomes one step when it ends, and a click, a key press or a preset is a step of its own.
 * Used by: the photo editor.
 */
import { useCallback, useReducer } from 'react';

export interface HistoryState<T> {
  past: T[];
  present: T;
  future: T[];
  /** The value when the gesture in progress began; null between gestures. */
  gesture: T | null;
}

export type HistoryAction<T> =
  | { type: 'set'; value: T; transient: boolean }
  | { type: 'commit' }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'reset'; value: T };

/** The most steps kept; older ones fall off. */
const LIMIT = 200;

export function historyReducer<T>(s: HistoryState<T>, a: HistoryAction<T>): HistoryState<T> {
  switch (a.type) {
    case 'set':
      if (a.transient) return { ...s, present: a.value, gesture: s.gesture ?? s.present };
      return { past: [...s.past, s.gesture ?? s.present].slice(-LIMIT), present: a.value, future: [], gesture: null };
    case 'commit':
      if (s.gesture === null) return s;
      if (s.gesture === s.present) return { ...s, gesture: null };
      return { past: [...s.past, s.gesture].slice(-LIMIT), present: s.present, future: [], gesture: null };
    case 'undo': {
      const settled = historyReducer(s, { type: 'commit' });
      const prev = settled.past[settled.past.length - 1];
      if (prev === undefined) return settled;
      return { past: settled.past.slice(0, -1), present: prev, future: [settled.present, ...settled.future], gesture: null };
    }
    case 'redo': {
      const next = s.future[0];
      if (next === undefined) return s;
      return { past: [...s.past, s.present], present: next, future: s.future.slice(1), gesture: null };
    }
    case 'reset':
      return { past: [], present: a.value, future: [], gesture: null };
  }
}

export function useHistory<T>(initial: T) {
  const [state, dispatch] = useReducer(historyReducer<T>, { past: [], present: initial, future: [], gesture: null });
  return {
    value: state.present,
    canUndo: state.past.length > 0 || (state.gesture !== null && state.gesture !== state.present),
    canRedo: state.future.length > 0,
    /** A drag is in progress: changes are transient until `commit`. */
    dragging: state.gesture !== null,
    /** Changes the value; `transient` while a drag is in progress (the step is made by `commit`). */
    set: useCallback((value: T, transient = false) => dispatch({ type: 'set', value, transient }), []),
    commit: useCallback(() => dispatch({ type: 'commit' }), []),
    undo: useCallback(() => dispatch({ type: 'undo' }), []),
    redo: useCallback(() => dispatch({ type: 'redo' }), []),
    reset: useCallback((value: T) => dispatch({ type: 'reset', value }), []),
  };
}
