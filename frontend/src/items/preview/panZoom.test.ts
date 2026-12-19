/**
 * @file panZoom.test.ts
 * @description The pan and zoom maths: the pan keeps the picture's edges outside its box (centred where it fits), zooming keeps the point under the pointer still, a pinch zooms and pans together within the zoom range (the default or the caller's), wheel deltas become pixels and zoom factors, and two taps make a double tap only when close in time and place.
 */
import { describe, expect, it } from 'vitest';
import { clampPan, distance, isDoubleTap, isZoomWheel, midpoint, pinchView, toggledZoom, wheelDelta, wheelZoomFactor, zoomAt } from './panZoom';
import { MAX_ZOOM } from './zoom';

const content = { width: 400, height: 300 };
const viewport = { width: 500, height: 400 };

describe('clampPan', () => {
  it('keeps a picture that fits centred', () => {
    expect(clampPan({ x: 80, y: -40 }, content, viewport, 1)).toEqual({ x: 0, y: 0 });
  });

  it('lets a zoomed picture move only until its edge meets the box', () => {
    // 800 × 600 in 500 × 400: 150 px of play on each side horizontally, 100 vertically.
    expect(clampPan({ x: 1000, y: -1000 }, content, viewport, 2)).toEqual({ x: 150, y: -100 });
    expect(clampPan({ x: 20, y: 30 }, content, viewport, 2)).toEqual({ x: 20, y: 30 });
  });

  it('centres an axis that still fits while the other overflows', () => {
    expect(clampPan({ x: 50, y: 50 }, { width: 400, height: 100 }, viewport, 2)).toEqual({ x: 50, y: 0 });
  });
});

describe('zoomAt', () => {
  it('keeps the point under the anchor in place', () => {
    const anchor = { x: 100, y: -50 };
    const pan = zoomAt({ x: 0, y: 0 }, 1, 2, anchor);
    // The picture point under the anchor, before and after: (anchor − pan) / zoom.
    expect((anchor.x - pan.x) / 2).toBeCloseTo(anchor.x / 1);
    expect((anchor.y - pan.y) / 2).toBeCloseTo(anchor.y / 1);
  });

  it('scales the pan about the centre for a centred zoom', () => {
    expect(zoomAt({ x: 30, y: -10 }, 2, 4, { x: 0, y: 0 })).toEqual({ x: 60, y: -20 });
  });
});

describe('pinchView', () => {
  const start = { zoom: 1, pan: { x: 0, y: 0 }, mid: { x: 50, y: 20 }, dist: 100 };

  it('zooms by the spread of the fingers about their midpoint', () => {
    const view = pinchView(start, start.mid, 200);
    expect(view.zoom).toBe(2);
    expect(view.pan).toEqual({ x: -50, y: -20 });
  });

  it('pans with the midpoint', () => {
    expect(pinchView(start, { x: 80, y: 20 }, 100).pan).toEqual({ x: 30, y: 0 });
  });

  it('stays in the zoom range', () => {
    expect(pinchView(start, start.mid, 50).zoom).toBe(1);
    expect(pinchView(start, start.mid, 100_000).zoom).toBe(MAX_ZOOM);
  });

  it('stays in the range it is given (a photo’s true-scale range)', () => {
    // A photo fitted at 25 %: 100 % is 4× fit, 800 % is 32×.
    const limits = { min: 1, max: 32 };
    expect(pinchView(start, start.mid, 2_000, limits).zoom).toBe(20);
    expect(pinchView(start, start.mid, 100_000, limits).zoom).toBe(32);
    expect(pinchView(start, start.mid, 10, { min: 0.5, max: 4 }).zoom).toBe(0.5);
  });

  it('has a distance and a midpoint for two fingers', () => {
    expect(distance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5);
    expect(midpoint({ x: 0, y: 10 }, { x: 4, y: 20 })).toEqual({ x: 2, y: 15 });
  });
});

describe('wheel', () => {
  const wheel = (deltaY: number, extra: Partial<{ deltaX: number; deltaMode: number; shiftKey: boolean }> = {}) => ({ deltaX: 0, deltaY, deltaMode: 0, shiftKey: false, ...extra });

  it('measures line and page wheels in pixels and turns Shift + wheel sideways', () => {
    expect(wheelDelta(wheel(3, { deltaMode: 1 }))).toEqual({ x: 0, y: 48 });
    expect(wheelDelta(wheel(1, { deltaMode: 2 }))).toEqual({ x: 0, y: 800 });
    expect(wheelDelta(wheel(40, { shiftKey: true }))).toEqual({ x: 40, y: 0 });
  });

  it('zooms only with Ctrl or ⌘ (a trackpad pinch arrives with Ctrl)', () => {
    expect(isZoomWheel({ ctrlKey: true, metaKey: false })).toBe(true);
    expect(isZoomWheel({ ctrlKey: false, metaKey: true })).toBe(true);
    expect(isZoomWheel({ ctrlKey: false, metaKey: false })).toBe(false);
  });

  it('follows a trackpad pinch exactly and caps a mouse notch at 25 %', () => {
    // Chrome sends a pinch of scale 1.05 as deltaY = −100·ln(1.05).
    expect(wheelZoomFactor(-100 * Math.log(1.05))).toBeCloseTo(1.05);
    expect(wheelZoomFactor(-100)).toBeCloseTo(1.25);
    expect(wheelZoomFactor(100)).toBeCloseTo(0.8);
  });
});

describe('double tap', () => {
  it('needs two taps close in time and place', () => {
    const first = { time: 1000, x: 10, y: 10 };
    expect(isDoubleTap(null, first)).toBe(false);
    expect(isDoubleTap(first, { time: 1200, x: 20, y: 15 })).toBe(true);
    expect(isDoubleTap(first, { time: 1400, x: 10, y: 10 })).toBe(false);
    expect(isDoubleTap(first, { time: 1100, x: 90, y: 10 })).toBe(false);
  });

  it('toggles between fit and 2×', () => {
    expect(toggledZoom(1)).toBe(2);
    expect(toggledZoom(3.5)).toBe(1);
  });
});
