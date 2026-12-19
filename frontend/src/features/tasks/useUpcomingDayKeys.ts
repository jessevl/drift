/**
 * @file useUpcomingDayKeys.ts
 * @description `[` and `]` step Upcoming one day back or forward, from the day the list is at (never before today); the week strip and the list follow. Nothing fires while typing, with a menu or dialog open, or with a modifier held.
 * Used by: the tasks landing (Upcoming).
 */
import { useEffect, useRef } from 'react';
import dayjs from 'dayjs';

const EDITABLE = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';

/** The day one step from `from`, or null when that would be before `todayISO`. */
export function steppedDay(from: string, step: 1 | -1, todayISO: string): string | null {
  const next = dayjs(from).add(step, 'day').format('YYYY-MM-DD');
  return next < todayISO ? null : next;
}

export function useUpcomingDayKeys(enabled: boolean, current: string, todayISO: string, onStep: (iso: string) => void): void {
  // The day after the last step: keys pressed faster than the view re-renders still walk on from it.
  const at = useRef(current);
  useEffect(() => {
    at.current = current;
  }, [current]);
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.key !== '[' && event.key !== ']') || event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest(EDITABLE) !== null)) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"], [role="menu"]') !== null) return;
      const next = steppedDay(at.current, event.key === ']' ? 1 : -1, todayISO);
      if (!next) return;
      event.preventDefault();
      at.current = next;
      onStep(next);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [enabled, todayISO, onStep]);
}
