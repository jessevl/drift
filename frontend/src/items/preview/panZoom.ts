/**
 * @file panZoom.ts
 * @description The pure maths of pan and zoom on a picture: zooming about a point (the pointer, a pinch's midpoint), keeping the pan inside the limits that stop the picture's edges from leaving its box (centred when it is smaller), a pinch's distance and midpoint, wheel deltas in pixels and the zoom factor of a Ctrl/⌘ wheel or a trackpad pinch, and double-tap detection.
 *
 * Positions are CSS pixels relative to the centre of the box the picture is clipped to; a pan of (0, 0) is the picture centred. The zoom is relative to "fit" (1); a photo in Quick Look converts it to its true scale (trueZoom.ts) for its limits and its percentage.
 * Used by: usePanZoom (Quick Look's images and the photo editor's stage).
 */
import { clampZoom, FIT_LIMITS, type ZoomLimits } from './zoom';

export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export const ORIGIN: Point = { x: 0, y: 0 };

/** A double click or a double tap goes from fit to this zoom (and back to fit from any other zoom), where the caller sets no other target (PDFs, comics, the photo editor). */
export const DOUBLE_ZOOM = 2;

/**
 * How far the picture's centre may move from the box's centre on each axis: half of what the zoomed picture overflows
 * the box by, so its edges can never come inside the box; 0 on an axis where it fits, so it stays centred there.
 */
function panLimit(content: Size, viewport: Size, zoom: number): Point {
  return { x: Math.max(0, (content.width * zoom - viewport.width) / 2), y: Math.max(0, (content.height * zoom - viewport.height) / 2) };
}

const within = (value: number, limit: number) => Math.min(limit, Math.max(-limit, value)) || 0;

/** The pan kept within the limits for this zoom. */
export function clampPan(pan: Point, content: Size, viewport: Size, zoom: number): Point {
  const limit = panLimit(content, viewport, zoom);
  return { x: within(pan.x, limit.x), y: within(pan.y, limit.y) };
}

/** The pan that keeps the picture's point under `anchor` in place while the zoom goes from `from` to `to`. */
export function zoomAt(pan: Point, from: number, to: number, anchor: Point): Point {
  const k = from > 0 ? to / from : 1;
  return { x: anchor.x - (anchor.x - pan.x) * k, y: anchor.y - (anchor.y - pan.y) * k };
}

export const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
export const midpoint = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** Where a pinch began: the zoom and pan then, and the two fingers' midpoint (box-centred) and distance. */
export interface PinchStart {
  zoom: number;
  pan: Point;
  mid: Point;
  dist: number;
}

/**
 * The view during a pinch: the zoom follows the fingers' spread, and the picture's point that was under the starting
 * midpoint stays under the current one, so a pinch zooms and pans at once. The zoom stays within the limits.
 */
export function pinchView(start: PinchStart, mid: Point, dist: number, limits: ZoomLimits = FIT_LIMITS): { zoom: number; pan: Point } {
  const zoom = clampZoom(start.dist > 0 ? (start.zoom * dist) / start.dist : start.zoom, limits);
  const k = zoom / start.zoom;
  return { zoom, pan: { x: mid.x - (start.mid.x - start.pan.x) * k, y: mid.y - (start.mid.y - start.pan.y) * k } };
}

interface WheelLike {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  shiftKey: boolean;
}

/** A line of a line-based wheel, and a page of a page-based one, in pixels. */
const LINE_PX = 16;
const PAGE_PX = 800;

/** A wheel's movement in pixels; Shift turns a vertical wheel sideways (where the browser has not already). */
export function wheelDelta(event: WheelLike): Point {
  const unit = event.deltaMode === 1 ? LINE_PX : event.deltaMode === 2 ? PAGE_PX : 1;
  const x = event.deltaX * unit;
  const y = event.deltaY * unit;
  return event.shiftKey && x === 0 ? { x: y, y: 0 } : { x, y };
}

/** A wheel that zooms: with Ctrl or ⌘ held, which is also how browsers report a trackpad pinch. */
export const isZoomWheel = (event: { ctrlKey: boolean; metaKey: boolean }): boolean => event.ctrlKey || event.metaKey;

/** The most one wheel event zooms by: a mouse wheel's notch (100 px) is a 25 % step, a trackpad pinch's small deltas are followed exactly. */
const MAX_WHEEL_STEP = 100 * Math.log(1.25);

/**
 * The zoom factor of a zooming wheel's vertical movement in pixels. Chrome reports a trackpad pinch of scale s as a
 * deltaY of −100·ln(s), so exp(−deltaY / 100) gives the pinch back; larger steps are capped.
 */
export function wheelZoomFactor(deltaY: number): number {
  return Math.exp(-Math.min(MAX_WHEEL_STEP, Math.max(-MAX_WHEEL_STEP, deltaY)) / 100);
}

/** A tap's time and place, for double-tap detection. */
export interface Tap {
  time: number;
  x: number;
  y: number;
}

/** The longest gap and the farthest distance between the two taps of a double tap. */
const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_PX = 30;

export function isDoubleTap(previous: Tap | null, next: Tap): boolean {
  return previous !== null && next.time - previous.time <= DOUBLE_TAP_MS && Math.hypot(next.x - previous.x, next.y - previous.y) <= DOUBLE_TAP_PX;
}

/** What a double click or double tap zooms to: fit when zoomed, else DOUBLE_ZOOM. */
export const toggledZoom = (zoom: number): number => (zoom > 1 ? 1 : DOUBLE_ZOOM);
