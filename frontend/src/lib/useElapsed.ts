/**
 * @file useElapsed.ts
 * @description Turns true once `active` has stayed true for `ms` milliseconds, so a "Loading…" state can become an error state instead of waiting forever. Goes back to false when `active` does.
 * Used by: the file viewer (a file whose content does not load), the item route (an item that does not arrive).
 */
import { useEffect, useState } from 'react';

/** How long something may load before the screen calls it stalled. */
export const STALL_MS = 10_000;

export function useElapsed(ms: number, active: boolean): boolean {
  const [elapsed, setElapsed] = useState(false);
  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => setElapsed(true), ms);
    return () => {
      clearTimeout(timer);
      setElapsed(false);
    };
  }, [ms, active]);
  return active && elapsed;
}
