/**
 * @file windowJump.ts
 * @description Jump-to-offset for a windowed base (over 5,000 rows): the grid's scroll height covers every matching row, and when the visible lines are not loaded yet it asks for the window at that offset instead of walking every page before it.
 * Used by: `Grid.tsx`.
 */
import { useEffect } from 'react';

/** How long a scrollbar drag must rest before the window moves to where it stopped. */
const JUMP_DELAY_MS = 120;

/**
 * Where to load next, or null when the visible lines are all loaded. `first` and `last` are the visible line indexes;
 * the window holds lines `start` up to `start + loaded`. The target is the middle of what is visible, so a drag that
 * stops lands with the rows around it loaded.
 */
export function jumpTarget(first: number, last: number, start: number, loaded: number): number | null {
  const unloaded = first < start || last >= start + loaded;
  return unloaded ? Math.floor((first + last) / 2) : null;
}

/** Calls `onJump` once the visible lines have rested on rows that are not loaded. */
export function useWindowJump(enabled: boolean, first: number | undefined, last: number | undefined, start: number, loaded: number, onJump: (index: number) => void): void {
  useEffect(() => {
    if (!enabled || first === undefined || last === undefined) return;
    const target = jumpTarget(first, last, start, loaded);
    if (target === null) return;
    const timer = setTimeout(() => onJump(target), JUMP_DELAY_MS);
    return () => clearTimeout(timer);
  }, [enabled, first, last, start, loaded, onJump]);
}
