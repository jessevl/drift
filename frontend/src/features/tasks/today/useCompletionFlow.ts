/**
 * @file useCompletionFlow.ts
 * @description The timeline of ticking a task off, as the Today board draws it: the circle fills and the check draws (180 ms), the title is struck and the row stays for a second, then it folds away (220 ms) and only then is the task really completed (so the "Completed" toast with Undo appears as the row leaves). Ticking again while it plays cancels it. With reduced motion the frames are skipped and the task is completed at once.
 *
 * The change is held back for about 1.4 s, so leaving the page (the row unmounts) commits it on the spot instead of losing the tick.
 * Used by: TaskRow.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { prefersReducedMotion } from '../reducedMotion';

export const FILL_MS = 180;
export const HOLD_MS = 1000;
export const FOLD_MS = 220;

/** `filling`: circle fills and the check draws; `holding`: title struck; `folding`: the row collapses. */
export type CompletionPhase = 'idle' | 'filling' | 'holding' | 'folding';

export function useCompletionFlow(commit: () => void): { phase: CompletionPhase; start: () => void; cancel: () => void } {
  const [phase, setPhase] = useState<CompletionPhase>('idle');
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const pending = useRef(false);
  const commitRef = useRef(commit);

  useEffect(() => {
    commitRef.current = commit;
  });

  const clear = useCallback(() => {
    for (const timer of timers.current) clearTimeout(timer);
    timers.current = [];
  }, []);

  const finish = useCallback(() => {
    clear();
    if (!pending.current) return;
    pending.current = false;
    setPhase('idle');
    commitRef.current();
  }, [clear]);

  const start = useCallback(() => {
    if (pending.current) return;
    if (prefersReducedMotion()) {
      commitRef.current();
      return;
    }
    pending.current = true;
    setPhase('filling');
    timers.current = [
      setTimeout(() => setPhase('holding'), FILL_MS),
      setTimeout(() => setPhase('folding'), FILL_MS + HOLD_MS),
      setTimeout(finish, FILL_MS + HOLD_MS + FOLD_MS),
    ];
  }, [finish]);

  const cancel = useCallback(() => {
    clear();
    pending.current = false;
    setPhase('idle');
  }, [clear]);

  // Leaving the page mid-animation must not lose the tick.
  useEffect(
    () => () => {
      clear();
      if (!pending.current) return;
      pending.current = false;
      commitRef.current();
    },
    [clear],
  );

  return { phase, start, cancel };
}

/**
 * The ref of a row that folds away in the `folding` phase: its height goes to zero over the fold. Back from a cancelled or
 * finished fold the row is a normal row again.
 */
export function useFoldingRow<T extends HTMLElement>(phase: CompletionPhase) {
  const row = useRef<T>(null);
  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    if (phase !== 'folding') {
      el.removeAttribute('style');
      return;
    }
    el.style.height = `${el.offsetHeight}px`;
    void el.offsetHeight;
    Object.assign(el.style, { height: '0px', paddingTop: '0px', paddingBottom: '0px', opacity: '0', borderBottomWidth: '0px' });
  }, [phase]);
  return row;
}
