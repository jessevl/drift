/**
 * @file photoPasteStore.ts
 * @description The queue that pastes a copied edit onto photos in the background: each photo is opened, its own recipe gets the chosen groups, and a full-size render is saved as a new version, one photo after another. The state is what the progress pill shows. The render code loads only when a paste starts.
 * Used by: the Photos selection's "Paste edits" and the progress pill.
 */
import { create } from 'zustand';
import type { PasteGroup, Recipe } from '@/items/edit/photo/engine/recipe';

interface PasteTarget {
  id: string;
  name: string;
}

interface Job extends PasteTarget {
  recipe: Recipe;
  groups: PasteGroup[];
}

interface PasteState {
  /** Photos waiting, the one in progress first, each with the edit pasted onto it. */
  queue: Job[];
  /** Counts of the current run, for "3 of 12". */
  total: number;
  done: number;
  failed: string[];
  running: boolean;
  start: (targets: PasteTarget[], recipe: Recipe, groups: PasteGroup[]) => void;
  /** Stops after the photo in progress. */
  cancel: () => void;
  dismiss: () => void;
}

/** Saves one photo with the pasted groups; injected so tests need no renderer. */
type PasteOne = (id: string, recipe: Recipe, groups: PasteGroup[]) => Promise<void>;

let pasteOne: PasteOne = async (id, recipe, groups) => {
  const { pasteInto } = await import('@/items/edit/photo/paste/pasteInto');
  await pasteInto(id, recipe, groups);
};

/** Tests replace the worker with a stub. */
export function setPasteRunner(run: PasteOne): void {
  pasteOne = run;
}

export const usePhotoPasteStore = create<PasteState>()((set, get) => ({
  queue: [],
  total: 0,
  done: 0,
  failed: [],
  running: false,
  start: (targets, recipe, groups) => {
    const state = get();
    const jobs = targets.map((t) => ({ ...t, recipe, groups }));
    set({ queue: [...state.queue, ...jobs], total: (state.running ? state.total : 0) + targets.length, ...(state.running ? {} : { done: 0, failed: [] }) });
    if (state.running) return;
    set({ running: true });
    const next = async (): Promise<void> => {
      const target = get().queue[0];
      if (!target) {
        set({ running: false });
        return;
      }
      try {
        await pasteOne(target.id, target.recipe, target.groups);
      } catch {
        set((s) => ({ failed: [...s.failed, target.name] }));
      }
      set((s) => ({ queue: s.queue.slice(1), done: s.done + 1 }));
      return next();
    };
    void next();
  },
  cancel: () => set((s) => ({ queue: s.queue.slice(0, 1), total: s.done + Math.min(1, s.queue.length) })),
  dismiss: () => set({ total: 0, done: 0, failed: [] }),
}));
