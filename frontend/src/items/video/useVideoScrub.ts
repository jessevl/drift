/**
 * @file useVideoScrub.ts
 * @description Turns the pointer over a tile into a position across it for video scrubbing: mouse hover, or press-and-hold then drag on touch (the page does not scroll during the drag). Off with reduced motion or for anything but a video, and then it returns no handlers, so a tile pays nothing.
 * Used by: PhotoTile, VisualMode.
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { usePrefersReducedMotion } from '@frameer/hooks/useMobileDetection';
import { fractionAt } from './stripModel';

/** A finger must rest this long before a drag scrubs instead of scrolling. */
const HOLD_MS = 350;

export interface ScrubHandlers {
  onPointerMove?: (event: PointerEvent) => void;
  onPointerEnter?: (event: PointerEvent) => void;
  onPointerLeave?: (event: PointerEvent) => void;
  onPointerCancel?: (event: PointerEvent) => void;
  onPointerUp?: (event: PointerEvent) => void;
  onPointerDown?: (event: PointerEvent) => void;
}

export function useVideoScrub(enabled: boolean, ref: RefObject<HTMLElement | null>): { fraction: number | null; handlers: ScrubHandlers } {
  const reduced = usePrefersReducedMotion();
  const on = enabled && !reduced;
  const [fraction, setFraction] = useState<number | null>(null);
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touching = useRef<'idle' | 'waiting' | 'dragging'>('idle');
  const move = useCallback(
    (event: { clientX: number }) => {
      const box = ref.current?.getBoundingClientRect();
      if (box) setFraction(fractionAt(event.clientX, box.left, box.width));
    },
    [ref],
  );
  const stop = useCallback(() => {
    if (hold.current) clearTimeout(hold.current);
    hold.current = null;
    touching.current = 'idle';
    setFraction(null);
  }, []);
  useEffect(() => () => {
    if (hold.current) clearTimeout(hold.current);
  }, []);
  // A touch drag must not also scroll the page: once the hold has passed, touchmove is cancelled (non-passive).
  useEffect(() => {
    const node = ref.current;
    if (!on || !node) return;
    const block = (event: TouchEvent) => {
      if (touching.current === 'dragging' && event.cancelable) event.preventDefault();
    };
    node.addEventListener('touchmove', block, { passive: false });
    return () => node.removeEventListener('touchmove', block);
  }, [on, ref]);

  if (!on) return { fraction: null, handlers: {} };
  return {
    fraction,
    handlers: {
      onPointerMove: (event: PointerEvent) => {
        if (event.pointerType === 'mouse') move(event);
        else if (touching.current === 'dragging') move(event);
      },
      onPointerEnter: (event: PointerEvent) => {
        if (event.pointerType === 'mouse') move(event);
      },
      onPointerLeave: stop,
      onPointerCancel: stop,
      onPointerUp: stop,
      onPointerDown: (event: PointerEvent) => {
        if (event.pointerType === 'mouse') return;
        touching.current = 'waiting';
        const x = event.clientX;
        hold.current = setTimeout(() => {
          touching.current = 'dragging';
          move({ clientX: x });
        }, HOLD_MS);
      },
    },
  };
}
