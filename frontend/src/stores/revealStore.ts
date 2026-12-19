/**
 * @file revealStore.ts
 * @description The file the user asked to be shown (the upload tray's "Show"): the open folder's list scrolls to it and flashes it once. A request older than a few seconds is dropped, so it cannot fire later in an unrelated visit.
 * Used by: UploadTray (asks), ChildrenView (answers).
 */
import { create } from 'zustand';

const FRESH_MS = 10_000;

interface RevealState {
  id: string | null;
  at: number;
  reveal: (id: string) => void;
  clear: () => void;
}

export const useRevealStore = create<RevealState>((set) => ({
  id: null,
  at: 0,
  reveal: (id) => set({ id, at: Date.now() }),
  clear: () => set({ id: null }),
}));

/** Whether a request is still worth answering. */
export const isFresh = (at: number, now: number = Date.now()): boolean => now - at < FRESH_MS;
