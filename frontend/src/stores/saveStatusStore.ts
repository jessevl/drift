/**
 * @file saveStatusStore.ts
 * @description Whether the open document is being saved: "saving" while an edit is on its way to the engine, "saved" for a moment after, then quiet. The docked bar shows it as a small "Saved" that fades in and out. A save that failed, or a document that cannot be saved (changed elsewhere, opened read-only), stays as "failed" with its words (`problem`) until the next save starts or the view leaves.
 *
 * Used by: the document hook and the office editor (report), the docked bar's save indicator.
 */
import { create } from 'zustand';

export type SavePhase = 'idle' | 'saving' | 'saved' | 'failed';

/** How long "Saved" stays before it fades (ms). */
export const SAVED_VISIBLE_MS = 2200;

interface SaveStatusState {
  itemId: string | null;
  phase: SavePhase;
  /** The words of a failed phase ("Changed elsewhere", "Anna is editing"); null shows "Could not save". */
  problem: string | null;
  begin: (itemId: string) => void;
  done: (itemId: string) => void;
  /** The save failed or cannot happen; stays until the next `begin` or `clear`. */
  fail: (itemId: string, problem?: string | null) => void;
  /** The item's view left: back to quiet if the state is still its own. */
  clear: (itemId: string) => void;
}

let fadeTimer: ReturnType<typeof setTimeout> | null = null;

export const useSaveStatusStore = create<SaveStatusState>()((set, get) => ({
  itemId: null,
  phase: 'idle',
  problem: null,
  begin: (itemId) => {
    if (fadeTimer) clearTimeout(fadeTimer);
    fadeTimer = null;
    set({ itemId, phase: 'saving', problem: null });
  },
  done: (itemId) => {
    if (get().itemId !== itemId) return;
    set({ phase: 'saved' });
    if (fadeTimer) clearTimeout(fadeTimer);
    fadeTimer = setTimeout(() => {
      fadeTimer = null;
      if (get().itemId === itemId && get().phase === 'saved') set({ phase: 'idle' });
    }, SAVED_VISIBLE_MS);
  },
  fail: (itemId, problem = null) => {
    if (fadeTimer) clearTimeout(fadeTimer);
    fadeTimer = null;
    set({ itemId, phase: 'failed', problem });
  },
  clear: (itemId) => {
    if (get().itemId !== itemId) return;
    if (fadeTimer) clearTimeout(fadeTimer);
    fadeTimer = null;
    set({ phase: 'idle', problem: null });
  },
}));
