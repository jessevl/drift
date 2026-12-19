/**
 * @file useTaskSwipe.ts
 * @description Swipe on a task row with a finger, like Reminders: right completes the task (or reopens a done one), left deletes it (the toast offers Undo). The row follows the finger over a coloured track that names the action; letting go past the threshold runs it, letting go before it slides the row back. Touch events only, so a mouse, the arrow keys and the keyboard shortcuts are untouched; a vertical move is left to the scroll.
 * Used by: TaskRow.
 */
import { useCallback, useMemo, useRef, useState, type CSSProperties, type TouchEvent } from 'react';
import { prefersReducedMotion } from './reducedMotion';

/** Movement before the direction is decided. */
const LOCK_DISTANCE = 10;
/** A swipe released this far from rest (px) runs its action. */
export const COMMIT_DISTANCE = 96;

export type SwipeAction = 'complete' | 'delete';

/** What a drag of `dx` px would do on release, or null while it is short of the threshold. */
export function swipeActionAt(dx: number): SwipeAction | null {
  if (dx >= COMMIT_DISTANCE) return 'complete';
  if (dx <= -COMMIT_DISTANCE) return 'delete';
  return null;
}

interface Options {
  onComplete: () => void;
  onDelete: () => void;
  /** Off while the row plays its completion or the list is a selection. */
  enabled?: boolean;
}

export function useTaskSwipe({ onComplete, onDelete, enabled = true }: Options) {
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ x: number; y: number } | null>(null);
  const axis = useRef<'horizontal' | 'vertical' | null>(null);
  const swiped = useRef(false);
  const latest = useRef(0);

  const onTouchStart = useCallback(
    (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!enabled || !touch || event.touches.length > 1) return;
      start.current = { x: touch.clientX, y: touch.clientY };
      axis.current = null;
      swiped.current = false;
      latest.current = 0;
    },
    [enabled],
  );

  const onTouchMove = useCallback(
    (event: TouchEvent) => {
      const touch = event.touches[0];
      const from = start.current;
      if (!from || !touch || axis.current === 'vertical') return;
      const moveX = touch.clientX - from.x;
      const moveY = touch.clientY - from.y;
      if (axis.current === null) {
        if (Math.abs(moveX) < LOCK_DISTANCE && Math.abs(moveY) < LOCK_DISTANCE) return;
        axis.current = Math.abs(moveX) > Math.abs(moveY) ? 'horizontal' : 'vertical';
        if (axis.current === 'vertical') return;
        setDragging(true);
      }
      swiped.current = true;
      latest.current = moveX;
      setDx(moveX);
    },
    [],
  );

  const finish = useCallback(
    (run: boolean) => {
      const from = start.current;
      start.current = null;
      const action = run && from && axis.current === 'horizontal' ? swipeActionAt(latest.current) : null;
      setDragging(false);
      setDx(0);
      if (action === 'complete') onComplete();
      else if (action === 'delete') onDelete();
    },
    [onComplete, onDelete],
  );

  const onTouchEnd = useCallback(() => finish(true), [finish]);
  const onTouchCancel = useCallback(() => finish(false), [finish]);

  const action = swipeActionAt(dx);
  const contentStyle = useMemo<CSSProperties>(
    () => ({ transform: dx === 0 ? undefined : `translateX(${dx}px)`, transition: dragging || prefersReducedMotion() ? 'none' : 'transform var(--dur-base) var(--ease-out)' }),
    [dx, dragging],
  );

  return { handlers: { onTouchStart, onTouchMove, onTouchEnd, onTouchCancel }, dx, dragging, action, contentStyle, wasSwipe: () => swiped.current };
}
