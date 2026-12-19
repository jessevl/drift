/**
 * @file useSwipeNav.ts
 * @description Touch swipes in Quick Look, as in Google Photos: a horizontal drag moves the picture with the finger and, past a quarter of the width or with a flick, steps to the next or previous item (the new one slides in from the other side; at either end the picture only gives a little and springs back); a downward drag shrinks the picture and closes. Nothing happens while the picture is zoomed (the drag pans it then), with two fingers (a pinch), on a video's or audio's own controls, or with a mouse or pen. The transform is written straight to the element, so a drag costs no React render.
 * Used by: QuickLook.
 */
import { useEffect, useLayoutEffect, useRef } from 'react';

/** How far a drag must go, as a share of the width, to step; a flick faster than this (px per ms) steps from less. */
const STEP_SHARE = 0.22;
const FLICK = 0.5;
/** A flick must still have moved this far (px), so a tap that wobbles is not one. */
const FLICK_MIN_PX = 30;
/** A drag down this far (px), or this fast, closes. */
const CLOSE_PX = 110;
const CLOSE_FLICK = 0.6;
/** Movement before the direction is decided. */
const SLOP = 10;
const IN_MS = 220;
/** Past an end the picture follows the finger this much. */
const RESIST = 0.3;

interface Options {
  /** The element that moves (the body around the viewer), as state so the listeners follow it. */
  element: HTMLElement | null;
  /** False while zoomed, editing or reduced to a pane that scrolls. */
  enabled: boolean;
  canPrev: boolean;
  canNext: boolean;
  onStep: (delta: 1 | -1) => void;
  onClose: () => void;
  reducedMotion: boolean;
}

interface Drag {
  id: number;
  x: number;
  y: number;
  axis: 'x' | 'y' | null;
  /** Recent samples for the release speed. */
  last: { t: number; x: number; y: number }[];
  /** A second finger came down: the gesture is a pinch and is over. */
  multi: boolean;
}

const IGNORED = 'video, audio, input, textarea, select, a, button, [data-no-swipe]';

export function useSwipeNav(options: Options): void {
  // The latest options, read by the listeners, which are attached once per element.
  const latest = useRef(options);
  useLayoutEffect(() => {
    latest.current = options;
  });
  const target = options.element;

  useEffect(() => {
    if (!target) return undefined;
    let drag: Drag | null = null;

    const set = (x: number, y: number, scale: number, opacity: number, transition: string) => {
      target.style.transition = transition;
      target.style.transform = x === 0 && y === 0 && scale === 1 ? '' : `translate3d(${x}px, ${y}px, 0) scale(${scale})`;
      target.style.opacity = opacity === 1 ? '' : String(opacity);
    };
    const springBack = () => set(0, 0, 1, 1, latest.current.reducedMotion ? 'none' : `transform ${IN_MS}ms var(--spring, cubic-bezier(0.2, 0.9, 0.3, 1.2)), opacity ${IN_MS}ms`);

    const onDown = (event: PointerEvent) => {
      const o = latest.current;
      if (event.pointerType !== 'touch') return;
      if (!event.isPrimary) {
        // The second finger: a pinch, not a swipe.
        if (drag) {
          drag.multi = true;
          springBack();
        }
        return;
      }
      // A first finger always starts afresh, even when the end of the last gesture was never seen.
      drag = null;
      if (!o.enabled || (event.target instanceof Element && event.target.closest(IGNORED))) return;
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, axis: null, last: [{ t: event.timeStamp, x: event.clientX, y: event.clientY }], multi: false };
    };

    const onMove = (event: PointerEvent) => {
      const o = latest.current;
      if (!drag || drag.multi || event.pointerId !== drag.id) return;
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      drag.last.push({ t: event.timeStamp, x: event.clientX, y: event.clientY });
      if (drag.last.length > 6) drag.last.shift();
      if (drag.axis === null) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < SLOP) return;
        drag.axis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
        // Upward drags are not a gesture of ours.
        if (drag.axis === 'y' && dy < 0) {
          drag = null;
          return;
        }
      }
      if (drag.axis === 'x') {
        const blocked = (dx > 0 && !o.canPrev) || (dx < 0 && !o.canNext);
        set(blocked ? dx * RESIST : dx, 0, 1, 1, 'none');
      } else {
        const progress = Math.min(1, Math.max(0, dy) / 400);
        set(0, Math.max(0, dy), 1 - progress * 0.25, 1 - progress * 0.5, 'none');
      }
    };

    const speed = (d: Drag, axis: 'x' | 'y') => {
      const first = d.last[0];
      const end = d.last[d.last.length - 1];
      if (!first || !end || end.t <= first.t) return 0;
      return ((axis === 'x' ? end.x - first.x : end.y - first.y) / (end.t - first.t));
    };

    const onUp = (event: PointerEvent) => {
      const o = latest.current;
      const d = drag;
      if (!d || event.pointerId !== d.id) {
        // One finger of a pinch lifted; the gesture ends when the tracked one does.
        return;
      }
      drag = null;
      if (d.multi || d.axis === null) {
        if (d.axis !== null || d.multi) springBack();
        return;
      }
      const width = target.offsetWidth || window.innerWidth;
      if (d.axis === 'y') {
        const dy = event.clientY - d.y;
        if (dy > CLOSE_PX || speed(d, 'y') > CLOSE_FLICK) o.onClose();
        else springBack();
        return;
      }
      const dx = event.clientX - d.x;
      const v = speed(d, 'x');
      const delta: 1 | -1 | 0 = dx < 0 ? 1 : dx > 0 ? -1 : 0;
      const wanted = Math.abs(dx) > width * STEP_SHARE || (Math.abs(dx) > FLICK_MIN_PX && Math.abs(v) > FLICK);
      const possible = delta === 1 ? o.canNext : delta === -1 ? o.canPrev : false;
      if (!wanted || !possible || delta === 0) {
        springBack();
        return;
      }
      if (o.reducedMotion) {
        set(0, 0, 1, 1, 'none');
        o.onStep(delta);
        return;
      }
      // The next picture is already prepared (its rendition decoded ahead, see preload.ts), so it takes the place at release and comes in from the far side: no exit animation to wait for.
      o.onStep(delta);
      set(delta * width * 0.3, 0, 1, 0, 'none');
      void target.offsetWidth;
      set(0, 0, 1, 1, `transform ${IN_MS}ms var(--ease-out, ease-out), opacity ${IN_MS}ms`);
    };

    const onCancel = () => {
      if (!drag) return;
      drag = null;
      springBack();
    };

    target.addEventListener('pointerdown', onDown, { capture: true });
    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', onUp);
    target.addEventListener('pointercancel', onCancel);
    return () => {
      target.removeEventListener('pointerdown', onDown, { capture: true });
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerup', onUp);
      target.removeEventListener('pointercancel', onCancel);
      target.style.transition = '';
      target.style.transform = '';
      target.style.opacity = '';
    };
  }, [target]);
}
