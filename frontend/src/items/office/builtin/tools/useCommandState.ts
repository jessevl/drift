/**
 * @file useCommandState.ts
 * @description Reads one editor command's state (on, its value, its options, whether it can run) from the editor's command store and re-renders when it changes. The three BetterOffice editors share the store's shape: `getState` returns a stable snapshot until the state changes, `subscribe` reports changes.
 * Used by: the format tool rows (DocxTools, XlsxTools, PptxTools).
 */
import { useCallback, useSyncExternalStore } from 'react';

interface Subscribable {
  subscribe(listener: () => void): () => void;
}

const never = () => () => undefined;

/** `read` must return the store's own snapshot (no new object per call): it is compared by identity. */
export function useCommandState<S extends Subscribable, T>(store: S | null, read: (store: S) => T, fallback: T): T {
  const subscribe = useCallback((listener: () => void) => (store ? store.subscribe(listener) : never()), [store]);
  return useSyncExternalStore(subscribe, () => (store ? read(store) : fallback), () => fallback);
}
