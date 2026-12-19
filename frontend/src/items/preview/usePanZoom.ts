/**
 * @file usePanZoom.ts
 * @description One set of pan and zoom gestures for a picture in a clipping box: a two-finger pinch (pointer events, and Safari's gesture events), Ctrl/⌘ + wheel and a trackpad pinch (which browsers send as Ctrl + wheel) zoom about the pointer, a drag (mouse or one finger) and a plain wheel or two-finger trackpad scroll pan while zoomed, and a double click or double tap toggles fit and a closer view (100 % for a photo in Quick Look, 2× elsewhere). At fit a plain wheel and a drag do nothing, so the page around behaves as before. The pan always keeps the picture's edges outside the box (centred where it is smaller).
 *
 * The zoom is the caller's (Quick Look keeps it for its keys and controls), relative to fit, and so are its limits and the double click's target (a photo in Quick Look goes from fit to 100 % and keeps within its true-scale range, trueZoom.ts; the others go to 2× within FIT_LIMITS); the pan is kept here. A single pointer on a control or on `[data-no-pan]` (a crop box, the drawing layer of the heal and mask tools, Quick Look's face drawing) is left to it: there, panning is Space + drag (with `spacePans`), a middle-button drag, two fingers, or the wheel. A pinch's second finger never reaches the tools below.
 * Used by: ZoomableImage (Quick Look's images and comic pages) and the photo editor's stage.
 */
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { clampZoom, FIT_LIMITS, type ZoomLimits } from './zoom';
import { clampPan, distance, isDoubleTap, isZoomWheel, midpoint, ORIGIN, pinchView, toggledZoom, wheelDelta, wheelZoomFactor, zoomAt, type PinchStart, type Point, type Size, type Tap } from './panZoom';

interface PanZoomOptions {
  /** The element that takes the gestures. */
  target: RefObject<HTMLElement | null>;
  zoom: number;
  onZoomChange: (zoom: number) => void;
  /** The picture's size at fit as it appears on screen (after a quarter turn), in CSS px. */
  content: Size;
  /** The box the picture is clipped to, in CSS px. */
  viewport: Size;
  /** The zoom origin (the clipping box's centre) in client coordinates for a point; the target's centre by default. */
  originAt?: (clientX: number, clientY: number) => Point;
  /** Space + drag pans (the photo editor; in Quick Look Space closes). */
  spacePans?: boolean;
  /** The zoom range, relative to fit; FIT_LIMITS by default. */
  limits?: ZoomLimits;
  /** What a double click or double tap goes to from a zoom; fit and 2× by default. */
  toggle?: (zoom: number) => number;
}

export interface PanZoom {
  pan: Point;
  /** A gesture is moving the picture: no transition, so it follows the fingers. */
  live: boolean;
  /** Space is held over the target, so a drag pans. */
  spaceHeld: boolean;
}

/** What a single pointer leaves alone: controls, and what the caller marks as its own. */
const OWNED = 'button, a[href], input, textarea, select, video[controls], [role="slider"], [data-no-pan]';
/** How long after the last wheel event the picture still counts as moving. */
const WHEEL_SETTLE_MS = 150;
/** How far a finger may move and still be a tap. */
const TAP_SLOP_PX = 10;

/** Where a double click or tap goes: the caller's target, or fit and 2×. */
const toggled = (s: { zoom: number; toggle?: ((zoom: number) => number) | undefined }): number => (s.toggle ? s.toggle(s.zoom) : toggledZoom(s.zoom));

function owned(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(OWNED) !== null;
}

function typing(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.tagName === 'TEXTAREA' || (target.tagName === 'INPUT' && !['range', 'checkbox', 'button', 'radio'].includes((target as HTMLInputElement).type));
}

/** Safari's GestureEvent (not in the DOM types): a pinch's scale and where it is. */
function gestureOf(event: Event): { scale: number; x: number; y: number } | null {
  if (!('scale' in event) || !('clientX' in event) || !('clientY' in event)) return null;
  const { scale, clientX, clientY } = event;
  return typeof scale === 'number' && typeof clientX === 'number' && typeof clientY === 'number' ? { scale, x: clientX, y: clientY } : null;
}

export function usePanZoom(options: PanZoomOptions): PanZoom {
  const { target, zoom, content, viewport } = options;
  const [view, setView] = useState({ zoom, pan: ORIGIN });
  const [live, setLive] = useState(false);
  const [spaceHeld, setSpaceHeld] = useState(false);
  let pan = view.pan;
  if (view.zoom !== zoom) {
    // The zoom changed from outside (the buttons, the keys, a reset): about the centre.
    pan = clampPan(zoomAt(view.pan, view.zoom, zoom, ORIGIN), content, viewport, zoom);
    setView({ zoom, pan });
  }
  pan = clampPan(pan, content, viewport, zoom);

  // The newest view and options, for the native listeners, which live as long as the target and not one render.
  const latest = useRef({ ...options, pan });
  useLayoutEffect(() => {
    latest.current = { ...options, pan };
  });

  useEffect(() => {
    const el = target.current;
    if (!el) return undefined;
    const touches = new Map<number, { x: number; y: number; owned: boolean }>();
    let drag: { id: number; x: number; y: number; pan: Point } | null = null;
    let pinch: PinchStart | null = null;
    let gesture: PinchStart | null = null;
    let tapStart: (Tap & { id: number }) | null = null;
    let lastTap: Tap | null = null;
    let lastPointer = 'mouse';
    let over = false;
    let space = false;
    let wheelTimer: ReturnType<typeof setTimeout> | undefined;

    const local = (x: number, y: number): Point => {
      const at = latest.current.originAt;
      const origin = at ? at(x, y) : (() => {
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })();
      return { x: x - origin.x, y: y - origin.y };
    };
    const apply = (nextZoom: number, nextPan: Point) => {
      const s = latest.current;
      const z = clampZoom(nextZoom, s.limits ?? FIT_LIMITS);
      const p = clampPan(nextPan, s.content, s.viewport, z);
      latest.current = { ...s, zoom: z, pan: p };
      setView({ zoom: z, pan: p });
      if (z !== s.zoom) s.onZoomChange(z);
    };
    const zoomTo = (to: number, x: number, y: number) => {
      const s = latest.current;
      const z = clampZoom(to, s.limits ?? FIT_LIMITS);
      apply(z, zoomAt(s.pan, s.zoom, z, local(x, y)));
    };
    const twoTouches = (): [Point, Point] | null => {
      const [a, b] = [...touches.values()];
      return a && b ? [a, b] : null;
    };
    const startDrag = (id: number, x: number, y: number) => {
      drag = { id, x, y, pan: latest.current.pan };
      setLive(true);
    };

    const onPointerDown = (e: PointerEvent) => {
      lastPointer = e.pointerType;
      const mine = owned(e.target);
      if (e.pointerType === 'touch') {
        touches.set(e.pointerId, { x: e.clientX, y: e.clientY, owned: mine });
        if (touches.size >= 2) {
          // The second finger pinches; the tools below never see it.
          e.stopPropagation();
          e.preventDefault();
          const pair = twoTouches();
          if (pair && touches.size === 2) {
            const s = latest.current;
            const mid = midpoint(pair[0], pair[1]);
            pinch = { zoom: s.zoom, pan: s.pan, mid: local(mid.x, mid.y), dist: distance(pair[0], pair[1]) };
            drag = null;
            tapStart = null;
            setLive(true);
          }
          return;
        }
        tapStart = mine ? null : { id: e.pointerId, time: e.timeStamp, x: e.clientX, y: e.clientY };
      }
      if (e.button === 1 || (e.button === 0 && space && latest.current.spacePans)) {
        // Middle button or Space: a pan even over a tool, which must not start drawing.
        e.preventDefault();
        e.stopPropagation();
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          // Not an active pointer (synthetic events): the window listeners still follow it.
        }
        startDrag(e.pointerId, e.clientX, e.clientY);
      } else if (e.button === 0 && !mine && latest.current.zoom > 1) startDrag(e.pointerId, e.clientX, e.clientY);
    };

    const onPointerMove = (e: PointerEvent) => {
      const touch = touches.get(e.pointerId);
      if (touch) {
        touch.x = e.clientX;
        touch.y = e.clientY;
      }
      if (tapStart?.id === e.pointerId && Math.hypot(e.clientX - tapStart.x, e.clientY - tapStart.y) > TAP_SLOP_PX) tapStart = null;
      const pair = pinch && touch ? twoTouches() : null;
      if (pinch && pair) {
        const mid = midpoint(pair[0], pair[1]);
        const next = pinchView(pinch, local(mid.x, mid.y), distance(pair[0], pair[1]), latest.current.limits);
        apply(next.zoom, next.pan);
      } else if (drag?.id === e.pointerId) {
        apply(latest.current.zoom, { x: drag.pan.x + e.clientX - drag.x, y: drag.pan.y + e.clientY - drag.y });
      }
    };

    const onPointerEnd = (e: PointerEvent) => {
      const wasPinch = pinch !== null;
      touches.delete(e.pointerId);
      if (pinch && touches.size < 2) {
        pinch = null;
        lastTap = null;
        // The finger left on the glass carries on panning.
        const [rest] = [...touches.entries()];
        drag = null;
        if (rest && !rest[1].owned && latest.current.zoom > 1) startDrag(rest[0], rest[1].x, rest[1].y);
      }
      if (drag?.id === e.pointerId) drag = null;
      if (!pinch && !drag) setLive(false);
      if (e.type === 'pointerup' && !wasPinch && tapStart?.id === e.pointerId) {
        const tap = { time: e.timeStamp, x: e.clientX, y: e.clientY };
        if (isDoubleTap(lastTap, tap)) {
          lastTap = null;
          zoomTo(toggled(latest.current), tap.x, tap.y);
        } else lastTap = tap;
      }
      if (tapStart?.id === e.pointerId) tapStart = null;
    };

    const onDoubleClick = (e: MouseEvent) => {
      // A double tap was handled above (and some browsers follow it with a dblclick).
      if (lastPointer === 'touch' || owned(e.target)) return;
      zoomTo(toggled(latest.current), e.clientX, e.clientY);
    };

    const onWheel = (e: WheelEvent) => {
      const s = latest.current;
      if (isZoomWheel(e)) {
        // Also keeps the browser from zooming the page.
        e.preventDefault();
        zoomTo(s.zoom * wheelZoomFactor(wheelDelta(e).y), e.clientX, e.clientY);
      } else if (s.zoom > 1) {
        e.preventDefault();
        const d = wheelDelta(e);
        apply(s.zoom, { x: s.pan.x - d.x, y: s.pan.y - d.y });
      } else return;
      setLive(true);
      clearTimeout(wheelTimer);
      wheelTimer = setTimeout(() => !pinch && !drag && !gesture && setLive(false), WHEEL_SETTLE_MS);
    };

    // Safari's trackpad pinch (and its touch pinch, which the pointer events above already follow).
    const onGestureStart = (e: Event) => {
      e.preventDefault();
      const g = gestureOf(e);
      if (!g || touches.size >= 2) return;
      const s = latest.current;
      gesture = { zoom: s.zoom, pan: s.pan, mid: local(g.x, g.y), dist: 1 };
      setLive(true);
    };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      const g = gestureOf(e);
      if (!g || !gesture || touches.size >= 2) return;
      const next = pinchView(gesture, local(g.x, g.y), g.scale, latest.current.limits);
      apply(next.zoom, next.pan);
    };
    const onGestureEnd = (e: Event) => {
      e.preventDefault();
      gesture = null;
      if (!pinch && !drag) setLive(false);
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== ' ' || !latest.current.spacePans) return;
      const down = e.type === 'keydown';
      if (down && (typing(e.target) || !over)) return;
      // Held over the picture, Space is the pan key, not a press of the focused button.
      if (down) e.preventDefault();
      space = down;
      setSpaceHeld(down);
    };
    const onEnter = () => (over = true);
    const onLeave = () => {
      over = false;
      if (space && !drag) {
        space = false;
        setSpaceHeld(false);
      }
    };

    el.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerEnd);
    window.addEventListener('pointercancel', onPointerEnd);
    el.addEventListener('dblclick', onDoubleClick);
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('gesturestart', onGestureStart);
    el.addEventListener('gesturechange', onGestureChange);
    el.addEventListener('gestureend', onGestureEnd);
    el.addEventListener('pointerenter', onEnter);
    el.addEventListener('pointerleave', onLeave);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKey, true);
    return () => {
      clearTimeout(wheelTimer);
      el.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerEnd);
      window.removeEventListener('pointercancel', onPointerEnd);
      el.removeEventListener('dblclick', onDoubleClick);
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('gesturestart', onGestureStart);
      el.removeEventListener('gesturechange', onGestureChange);
      el.removeEventListener('gestureend', onGestureEnd);
      el.removeEventListener('pointerenter', onEnter);
      el.removeEventListener('pointerleave', onLeave);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onKey, true);
    };
  }, [target]);

  return { pan, live, spaceHeld };
}
