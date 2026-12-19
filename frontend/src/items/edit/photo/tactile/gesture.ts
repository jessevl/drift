/**
 * @file gesture.ts
 * @description The value gesture every tactile control uses while a pointer drags: changes are reported as transient at most once per animation frame (the newest wins, so the editor renders once a frame however fast the pointer moves), the last one is flushed before the commit that makes the drag one undo step; a wheel burst settles into one step after a short pause. Also the detent's feedback: a tiny haptic tick on touch devices that vibrate, never under reduced motion.
 * Used by: ScrubDial, Slider (RangeRow), ColorWheel, CurveSection, TargetOverlay.
 */
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { hapticSelection } from '@frameer/lib/haptics';

export interface FrameBatcher<T> {
  /** Queues a value; it is delivered on the next animation frame unless a newer one replaces it. */
  push: (value: T) => void;
  /** Delivers the queued value now (before a commit). */
  flush: () => void;
  /** Drops the queued value. */
  cancel: () => void;
}

const raf = (cb: () => void): number => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(cb) : (setTimeout(cb, 16) as unknown as number));
const caf = (id: number) => (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame(id) : clearTimeout(id));

/** Coalesces values to one delivery per animation frame. */
export function frameBatcher<T>(deliver: (value: T) => void): FrameBatcher<T> {
  let pending: { value: T } | null = null;
  let frame: number | null = null;
  const run = () => {
    frame = null;
    const p = pending;
    pending = null;
    if (p) deliver(p.value);
  };
  return {
    push: (value) => {
      pending = { value };
      if (frame === null) frame = raf(run);
    },
    flush: () => {
      if (frame !== null) caf(frame);
      run();
    },
    cancel: () => {
      if (frame !== null) caf(frame);
      frame = null;
      pending = null;
    },
  };
}

/** Whether the person asked for less motion. */
export function reducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** The detent's click: a very short vibration on touch devices that support it (an enhancement only), and a small pulse of the element. */
export function detentFeedback(pointerType: string | null, element?: Element | null): void {
  if (reducedMotion()) return;
  if (pointerType === 'touch') hapticSelection();
  if (element && typeof element.animate === 'function') {
    element.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.5)' }, { transform: 'scale(1)' }], { duration: 160, easing: 'cubic-bezier(.2,.9,.25,1.15)' });
  }
}

/** How long a wheel burst rests before it becomes one undo step. */
export const WHEEL_SETTLE_MS = 350;

/** A frame batcher for a component: it always delivers through the newest `deliver`, and drops a queued value on unmount. */
export function useFrameBatch<T>(deliver: (value: T) => void): FrameBatcher<T> {
  const latest = useRef(deliver);
  useEffect(() => {
    latest.current = deliver;
  });
  const batcher = useRef<FrameBatcher<T> | null>(null);
  const get = useCallback(() => (batcher.current ??= frameBatcher<T>((v) => latest.current(v))), []);
  useEffect(() => () => batcher.current?.cancel(), []);
  return useMemo(() => ({ push: (v: T) => get().push(v), flush: () => get().flush(), cancel: () => get().cancel() }), [get]);
}
