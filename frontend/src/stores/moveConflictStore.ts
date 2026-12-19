/**
 * @file moveConflictStore.ts
 * @description The question a move asks when the target folder already has items of the same names: which of Keep both, Replace or Skip, per item or for all. `ask` resolves with one choice per name, or null when the person closes the dialog (the move is cancelled).
 * Used by: the move and drag-and-drop operations (items/actions/operations.ts), MoveConflictDialog.
 */
import { create } from 'zustand';

export type MoveChoice = 'suffix' | 'replace' | 'skip';

interface MoveConflictState {
  /** The names waiting for an answer; null when nothing is asked. */
  names: readonly string[] | null;
  ask: (names: readonly string[]) => Promise<MoveChoice[] | null>;
  settle: (choices: MoveChoice[] | null) => void;
}

let resolver: ((choices: MoveChoice[] | null) => void) | null = null;

export const useMoveConflictStore = create<MoveConflictState>()((set) => ({
  names: null,
  ask: (names) =>
    new Promise((resolve) => {
      resolver?.(null);
      resolver = resolve;
      set({ names });
    }),
  settle: (choices) => {
    const done = resolver;
    resolver = null;
    set({ names: null });
    done?.(choices);
  },
}));
