/**
 * @file togglePrefs.ts
 * @description Whether each toggle block is open, remembered per device (localStorage, by block id) and shared by every toggle on screen through a small store. A toggle nobody closed is open.
 * Used by: page-editor's toggle block.
 */
import { useSyncExternalStore } from 'react';

const KEY = 'drift-toggles-closed';
const listeners = new Set<() => void>();
let closed: Set<string> | null = null;

function load(): Set<string> {
  if (closed) return closed;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    closed = new Set(Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    closed = new Set();
  }
  return closed;
}

export function isToggleOpen(id: string): boolean {
  return !load().has(id);
}

export function setToggleOpen(id: string, open: boolean): void {
  const set = load();
  if (open === !set.has(id)) return;
  if (open) set.delete(id);
  else set.add(id);
  try {
    localStorage.setItem(KEY, JSON.stringify([...set]));
  } catch {
    // Storage full or blocked: the toggle still works for this visit.
  }
  listeners.forEach((listener) => listener());
}

export function subscribeToggles(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The open state of one toggle, live. */
export function useToggleOpen(id: string): boolean {
  return useSyncExternalStore(subscribeToggles, () => isToggleOpen(id));
}
