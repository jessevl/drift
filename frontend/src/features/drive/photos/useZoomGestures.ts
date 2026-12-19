/**
 * @file useZoomGestures.ts
 * @description The size gestures of Photos (pinch or Cmd +/- change the photo size, the grouping has its own pill and the Z key): a two-finger pinch on touch screens, Ctrl/Cmd + wheel (a mouse wheel, and what Chrome, Edge and Firefox send for a trackpad pinch), Safari's `gesturestart`/`gesturechange` (its trackpad and iOS pinch), and Cmd/Ctrl with + and - while the timeline has focus. A gesture is read as one continuous scale; each time it passes a step's ratio the size moves one step, so a long pinch walks through the steps one by one. The point under the fingers or the pointer goes with the step, so the view can keep that photo where it was. Every gesture calls `preventDefault` so the browser's own page zoom stays out of it; the browser shortcut is untouched anywhere else.
 * Used by: PhotosView, usePhotosKeyboard.
 */
import {
  useEffect,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from "react";
import type { PhotoAnchor } from "./rowsModel";

/** The scale a gesture must reach (or its inverse) for one step: a quarter bigger or smaller. */
export const STEP_RATIO = 1.25;
/** Wheel pixels per e-fold of scale: a mouse notch (about 100 px) passes one step, a trackpad pinch (many small events) several. */
const WHEEL_SCALE = 100;
/** A pause this long ends a wheel gesture: its scale starts again from 1. */
const WHEEL_IDLE_MS = 220;

export type Direction = "bigger" | "smaller";
/** Where the gesture happens, in viewport pixels. */
export interface ZoomPoint {
  x: number;
  y: number;
}

/** The running scale of one gesture and the steps it has made. */
export interface GestureScale {
  /** The scale since the last step (1 at the start). */
  scale: number;
}

/**
 * Feeds a new scale factor into a gesture; returns the step it passes (and resets the scale for the next one), or null.
 * Pure, so the thresholds are tested without events.
 */
export function feedScale(state: GestureScale, factor: number): Direction | null {
  if (!Number.isFinite(factor) || factor <= 0) return null;
  state.scale *= factor;
  if (state.scale >= STEP_RATIO) {
    state.scale = 1;
    return "bigger";
  }
  if (state.scale <= 1 / STEP_RATIO) {
    state.scale = 1;
    return "smaller";
  }
  return null;
}

/** The scale factor of one wheel event: spreading fingers or rolling the wheel forward (negative delta) is bigger. Lines and pages count as about 16 and 400 px. */
export function wheelFactor(deltaY: number, deltaMode = 0): number {
  const pixels = deltaY * (deltaMode === 1 ? 16 : deltaMode === 2 ? 400 : 1);
  return Math.exp(-pixels / WHEEL_SCALE);
}

/** The key handler for the section's `onKeyDown`: runs only while focus is inside the timeline. */
export function zoomKeyHandler(onStep: (direction: Direction) => void) {
  return (event: ReactKeyboardEvent) => {
    if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
    if (event.key === "+" || event.key === "=") onStep("bigger");
    else if (event.key === "-" || event.key === "_") onStep("smaller");
    else return;
    event.preventDefault();
  };
}

/** Safari's gesture events (not in the DOM typings). */
interface SafariGestureEvent extends UIEvent {
  scale: number;
  clientX: number;
  clientY: number;
}

/** Attaches the wheel, touch and Safari gesture handlers to an element. `bigger` = larger photos. */
export function useZoomGestures(
  ref: RefObject<HTMLElement | null>,
  onStep: (direction: Direction, at?: ZoomPoint) => void,
): void {
  // Read through a ref: the handler changes with the scroll position, the listeners stay.
  const latest = useRef(onStep);
  useEffect(() => {
    latest.current = onStep;
  });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const step = (direction: Direction | null, at: ZoomPoint) => {
      if (direction) latest.current(direction, at);
    };

    const wheel: GestureScale = { scale: 1 };
    let wheelTimer: ReturnType<typeof setTimeout> | undefined;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      clearTimeout(wheelTimer);
      wheelTimer = setTimeout(() => (wheel.scale = 1), WHEEL_IDLE_MS);
      step(feedScale(wheel, wheelFactor(event.deltaY, event.deltaMode)), { x: event.clientX, y: event.clientY });
    };

    // Touch pinch: the scale is the change of the fingers' distance since the last event.
    const pinch: GestureScale = { scale: 1 };
    let lastDistance = 0;
    const distance = (touches: TouchList) =>
      Math.hypot(
        (touches[0]?.clientX ?? 0) - (touches[1]?.clientX ?? 0),
        (touches[0]?.clientY ?? 0) - (touches[1]?.clientY ?? 0),
      );
    const middle = (touches: TouchList): ZoomPoint => ({
      x: ((touches[0]?.clientX ?? 0) + (touches[1]?.clientX ?? 0)) / 2,
      y: ((touches[0]?.clientY ?? 0) + (touches[1]?.clientY ?? 0)) / 2,
    });
    const onTouchStart = (event: TouchEvent) => {
      lastDistance = event.touches.length === 2 ? distance(event.touches) : 0;
      pinch.scale = 1;
    };
    const onTouchMove = (event: TouchEvent) => {
      if (event.touches.length !== 2 || lastDistance === 0) return;
      event.preventDefault();
      const now = distance(event.touches);
      const factor = now / lastDistance;
      lastDistance = now;
      step(feedScale(pinch, factor), middle(event.touches));
    };
    const onTouchEnd = (event: TouchEvent) => {
      if (event.touches.length < 2) lastDistance = 0;
    };

    // Safari: a trackpad pinch on a Mac (and a pinch on iOS, where the touch handler already counts it) arrives as gesture events.
    const gesture: GestureScale = { scale: 1 };
    let lastScale = 1;
    const onGestureStart = (event: Event) => {
      event.preventDefault();
      gesture.scale = 1;
      lastScale = 1;
    };
    const onGestureChange = (event: Event) => {
      event.preventDefault();
      const g = event as SafariGestureEvent;
      if (lastDistance !== 0 || typeof g.scale !== "number") return;
      const factor = g.scale / lastScale;
      lastScale = g.scale;
      step(feedScale(gesture, factor), { x: g.clientX, y: g.clientY });
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd, { passive: true });
    el.addEventListener("touchcancel", onTouchEnd, { passive: true });
    el.addEventListener("gesturestart", onGestureStart, { passive: false });
    el.addEventListener("gesturechange", onGestureChange, { passive: false });
    return () => {
      clearTimeout(wheelTimer);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchEnd);
      el.removeEventListener("gesturestart", onGestureStart);
      el.removeEventListener("gesturechange", onGestureChange);
    };
    // The scroll container is always rendered, so the listeners attach once.
  }, [ref]);
}

/** The photo under a point of the timeline, as an anchor for the next layout: which photo, where on it, and how far below the scroll container's top. Undefined off a photo (a header, a card). */
export function photoAnchorAt(scroller: HTMLElement | null, at: ZoomPoint | undefined): PhotoAnchor | undefined {
  if (!scroller || !at || typeof document.elementFromPoint !== "function") return undefined;
  const tile = document.elementFromPoint(at.x, at.y)?.closest<HTMLElement>("[data-photo-id]");
  const id = tile?.dataset.photoId;
  if (!tile || !id || !scroller.contains(tile)) return undefined;
  const rect = tile.getBoundingClientRect();
  const ratio = rect.height > 0 ? Math.min(1, Math.max(0, (at.y - rect.top) / rect.height)) : 0.5;
  return { id, ratio, offset: at.y - scroller.getBoundingClientRect().top };
}
