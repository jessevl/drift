/**
 * @file keyRows.ts
 * @description The rows the task keys act on: putting the keyboard on a row (its ring and the real focus on its title button), ticking a row the way its circle does (the check draws, the row lingers struck, then folds away; a second tick while it lingers takes it back), and moving the keyboard on to the row that takes a row's place when it leaves the list.
 * Used by: useTaskKeys, TaskRow, the Anytime rows of Today.
 */
import { useEffect, useLayoutEffect, useRef } from 'react';
import { useTaskKeyFocusStore } from '@/stores/taskKeyFocusStore';

const ROWS = '[data-task-keys] [data-task-id]';

/** The ids of the rows in the regions, in the order they are drawn. */
export function visibleIds(): string[] {
  return [...document.querySelectorAll<HTMLElement>(ROWS)].map((el) => el.dataset.taskId ?? '').filter(Boolean);
}

/**
 * Puts the keyboard on a row: the row draws its ring (the store) and its title button takes the real focus, so a screen reader
 * announces the task and the browser keeps the row in view. A row without a title button takes it itself.
 */
export function focusTaskRow(id: string | null): void {
  useTaskKeyFocusStore.getState().setFocused(id);
  if (!id) return;
  const row = document.querySelector<HTMLElement>(`[data-task-keys] [data-task-id="${CSS.escape(id)}"]`);
  if (!row) return;
  const target = row.querySelector<HTMLElement>('[data-task-open]') ?? row;
  if (target === row && !row.hasAttribute('tabindex')) row.tabIndex = -1;
  target.focus({ preventScroll: true });
  row.scrollIntoView({ block: 'nearest' });
}

/** What each drawn row does when it is ticked, by task id: the same as a click on its circle. */
const ticks = new Map<string, () => void>();

/** Ticks the row of `id` as its circle would (the completion frames play and the row lingers). False when no such row is drawn. */
export function tickRow(id: string): boolean {
  const tick = ticks.get(id);
  if (!tick) return false;
  tick();
  return true;
}

/**
 * A row's part in the keys: X ticks it as its circle does (`tick`), and when the row the keyboard is on leaves the list (ticked,
 * moved away by a filter), the keyboard goes to the row that took its place, or the one before it at the end.
 */
export function useKeyRow(id: string, tick: () => void): void {
  const latest = useRef(tick);
  useEffect(() => {
    latest.current = tick;
  });
  useEffect(() => {
    const run = () => latest.current();
    ticks.set(id, run);
    return () => {
      if (ticks.get(id) === run) ticks.delete(id);
    };
  }, [id]);
  useLayoutEffect(
    () => () => {
      if (useTaskKeyFocusStore.getState().focusedId !== id) return;
      // The row is still in the page while this runs (a layout cleanup comes before React removes it): its neighbours are known.
      const ids = visibleIds();
      const at = ids.indexOf(id);
      if (at < 0) return;
      const after = ids[at + 1];
      const before = ids[at - 1];
      requestAnimationFrame(() => {
        // Gone for good (not drawn again under the same id), and the keyboard was not put somewhere else meanwhile.
        if (useTaskKeyFocusStore.getState().focusedId !== id || visibleIds().includes(id)) return;
        const now = visibleIds();
        const next = (after && now.includes(after) ? after : undefined) ?? (before && now.includes(before) ? before : undefined);
        // Its neighbours went too: the whole list changed (another view, another list), so the keyboard starts afresh there.
        if (!next) {
          useTaskKeyFocusStore.getState().setFocused(null);
          return;
        }
        // The person put the focus somewhere else meanwhile (the tree, the panel): the ring moves, the focus stays where it is.
        const active = document.activeElement;
        if (active instanceof HTMLElement && active !== document.body && !active.closest('[data-task-keys]')) useTaskKeyFocusStore.getState().setFocused(next);
        else focusTaskRow(next);
      });
    },
    [id],
  );
}
