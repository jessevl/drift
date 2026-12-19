/**
 * @file settledCommands.ts
 * @description The spreadsheet editor's command store as the tool row reads it: the same store, but it tells its listeners about a change only once the states have held still for a moment, and reads stay as they were told until then.
 *
 * Why: on every selection change BetterOffice 0.6.1 reports some states for one step before it settles them (Redo turns
 * enabled, then "nothing-to-redo" 5 to 10 ms later; Undo the same on a fresh file). A tool row that follows every report
 * makes those buttons blink at each cell move, about 30 times a second while a range is dragged. Execution and the
 * other members are the store's own.
 * Used by: XlsxPane (for XlsxTools).
 */
import type { XlsxCommandStore } from '@betteroffice/xlsx-react';

/** How long the states must hold still before the tool row hears of them; the editor's own flips last 5 to 10 ms. */
export const SETTLE_MS = 40;

export function settledCommands(store: XlsxCommandStore, quietMs = SETTLE_MS): XlsxCommandStore {
  const listeners = new Set<() => void>();
  const told = new Map<string, unknown>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let detach: (() => void) | null = null;

  const tell = () => {
    timer = undefined;
    told.clear();
    for (const listener of [...listeners]) listener();
  };
  const changed = () => {
    clearTimeout(timer);
    timer = setTimeout(tell, quietMs);
  };
  const subscribe = (listener: () => void) => {
    if (!detach) {
      // What was read before anyone listened may be stale by now: the first listener's check reads afresh.
      told.clear();
      detach = store.subscribe(changed);
    }
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (listeners.size > 0 || !detach) return;
      detach();
      detach = null;
      clearTimeout(timer);
    };
  };
  const getState = (id: string, args?: unknown): unknown => {
    const key = args === undefined ? id : `${id}\u0000${JSON.stringify(args)}`;
    if (told.has(key)) return told.get(key);
    // The store's getState is overloaded per command id; this passes any id and its args through unchanged.
    const state: unknown = (store.getState as (id: string, args?: unknown) => unknown)(id, args);
    told.set(key, state);
    return state;
  };

  // A new object (the store is frozen, so a proxy may not change its members): execution and descriptors are the store's own.
  return {
    getDescriptor: store.getDescriptor.bind(store) as XlsxCommandStore['getDescriptor'],
    getState: getState as XlsxCommandStore['getState'],
    subscribe,
    execute: store.execute.bind(store) as XlsxCommandStore['execute'],
  };
}
