/**
 * @file serverKnown.ts
 * @description Which items this device made that the server has not confirmed yet. A request about such an item (its state, backlinks, history, presence) can only answer 404, which the console logs as an error on the first open of every new page; the callers ask `isLocalOnly` and leave it for later, and `useOnServer` tells a component when to ask.
 * Used by: sync/adapter (marks a created item), sync/engine/serverResult (the server's copy arrives), the item state store, the page history, backlinks and presence.
 */
import { useSyncExternalStore } from 'react';

const localOnly = new Set<string>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

/** A created item the server has not seen yet. */
export function markLocalOnly(id: string): void {
  if (localOnly.has(id)) return;
  localOnly.add(id);
  notify();
}

/** The server's copy of the item arrived (a create confirmed, or an item it sent). */
export function markOnServer(id: string): void {
  if (localOnly.delete(id)) notify();
}

export function isLocalOnly(id: string): boolean {
  return localOnly.has(id);
}

/** False while the item exists only on this device; true for every other item. */
export function useOnServer(id: string | null | undefined): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => !id || !localOnly.has(id),
  );
}
