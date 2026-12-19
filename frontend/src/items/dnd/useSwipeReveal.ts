/**
 * @file useSwipeReveal.ts
 * @description Touch swipe for list rows: swiping a row left slides it aside and leaves its action tray (Star, Move, Delete) open; a tap on the row, a swipe back or a swipe on another row closes it. The gesture only starts once the move is clearly horizontal, so a vertical scroll never becomes a swipe. The same actions are always reachable through the row's … button, which opens the action sheet, so nothing depends on the gesture.
 * Replaces the earlier right/left "run on release" swipe (ported from planneer@a73f6b2:frontend/src/hooks/useSwipeActions.tsx), which gave no way to see or choose the action.
 * Used by: the phone rows of the table mode.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type TouchEvent } from 'react';
import { create } from 'zustand';
import { usePrefersReducedMotion } from '@frameer/hooks/useMobileDetection';

/** Width of the open tray: three 64 px actions. */
export const TRAY_WIDTH = 192;
/** Movement before the direction is decided. */
const LOCK_DISTANCE = 10;
/** A drag past this far from closed settles open. */
const OPEN_AT = 64;
const OVERSHOOT = 24;

/** Which row's tray is open; opening one closes the others. */
const useOpenRow = create<{ openId: string | null; set: (id: string | null) => void }>()((set) => ({ openId: null, set: (openId) => set({ openId }) }));

/** Where a drag that started at `startOffset` and moved `dx` ends up: clamped to the tray, with a little rubber band. */
export function dragOffset(startOffset: number, dx: number): number {
  return Math.min(0, Math.max(-(TRAY_WIDTH + OVERSHOOT), startOffset + dx));
}

/** Whether a drag released at `offset` settles open. */
export function settlesOpen(offset: number, wasOpen: boolean): boolean {
  return wasOpen ? offset < -(TRAY_WIDTH - OPEN_AT) : offset < -OPEN_AT;
}

export interface SwipeRevealResult {
  handlers: {
    onTouchStart: (event: TouchEvent) => void;
    onTouchMove: (event: TouchEvent) => void;
    onTouchEnd: () => void;
    onTouchCancel: () => void;
  };
  open: boolean;
  close: () => void;
  /** Whether the tray may be seen: open, or being dragged. Otherwise the row hides it, so nothing behind the content can show through a translucent fill (a selected row's coral wash). */
  revealing: boolean;
  /** Transform for the content that slides. */
  contentStyle: CSSProperties;
  /** True while a horizontal drag is under way, and for the click that ends it. */
  wasSwipe: () => boolean;
}

export function useSwipeReveal(id: string, enabled = true): SwipeRevealResult {
  const reducedMotion = usePrefersReducedMotion();
  const open = useOpenRow((s) => s.openId === id);
  const setOpenId = useOpenRow((s) => s.set);
  const [drag, setDrag] = useState<number | null>(null);
  const start = useRef<{ x: number; y: number; offset: number } | null>(null);
  const axis = useRef<'horizontal' | 'vertical' | null>(null);
  const swiped = useRef(false);
  const latest = useRef(0);

  const close = useCallback(() => {
    if (useOpenRow.getState().openId === id) setOpenId(null);
  }, [id, setOpenId]);

  // A row that unmounts (scrolled out of the virtual list, or deleted) must not keep the tray registered as open.
  useEffect(() => close, [close]);

  const onTouchStart = useCallback(
    (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!enabled || !touch) return;
      start.current = { x: touch.clientX, y: touch.clientY, offset: open ? -TRAY_WIDTH : 0 };
      axis.current = null;
      swiped.current = false;
    },
    [enabled, open],
  );

  const onTouchMove = useCallback(
    (event: TouchEvent) => {
      const touch = event.touches[0];
      const from = start.current;
      if (!enabled || !from || !touch || axis.current === 'vertical') return;
      const dx = touch.clientX - from.x;
      const dy = touch.clientY - from.y;
      if (axis.current === null) {
        if (Math.abs(dx) < LOCK_DISTANCE && Math.abs(dy) < LOCK_DISTANCE) return;
        axis.current = Math.abs(dx) > Math.abs(dy) ? 'horizontal' : 'vertical';
        if (axis.current === 'vertical') return;
        // Another row's tray closes as soon as this one starts to move.
        const current = useOpenRow.getState().openId;
        if (current !== null && current !== id) setOpenId(null);
      }
      swiped.current = true;
      latest.current = dragOffset(from.offset, dx);
      setDrag(latest.current);
    },
    [enabled, id, setOpenId],
  );

  const onTouchEnd = useCallback(() => {
    const from = start.current;
    start.current = null;
    if (from && swiped.current && axis.current === 'horizontal') setOpenId(settlesOpen(latest.current, from.offset !== 0) ? id : null);
    setDrag(null);
  }, [id, setOpenId]);

  const onTouchCancel = useCallback(() => {
    start.current = null;
    setDrag(null);
  }, []);

  const offset = drag ?? (open ? -TRAY_WIDTH : 0);
  const contentStyle = useMemo<CSSProperties>(
    () => ({ transform: `translateX(${offset}px)`, transition: drag !== null || reducedMotion ? 'none' : `transform var(--dur-base) var(--ease-out)` }),
    [offset, drag, reducedMotion],
  );

  return { handlers: { onTouchStart, onTouchMove, onTouchEnd, onTouchCancel }, open, close, revealing: open || drag !== null, contentStyle, wasSwipe: () => swiped.current };
}
