/**
 * @file usePanZoom.test.tsx
 * @description The shared pan and zoom gestures on a 400 × 300 box showing a picture that fits it (and, for a photo, its true-scale range and double-click target): Ctrl + wheel zooms about the pointer and keeps the page from zooming, a plain wheel does nothing at fit and pans when zoomed, a drag pans only when zoomed and not on a tool, a two-finger pinch zooms and pans and its second finger never reaches the tool, Space + drag pans over a tool, a double click and a double tap toggle fit and 2×, Safari's gesture events zoom, and a zoom from outside (buttons, keys) keeps the centre.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { oneToOne, toggleZoom, trueLimits } from './trueZoom';
import { usePanZoom } from './usePanZoom';
import type { ZoomLimits } from './zoom';

const SIZE = { width: 400, height: 300 };

interface HarnessProps {
  initial?: number;
  onToolDown?: () => void;
  limits?: ZoomLimits;
  toggle?: (zoom: number) => number;
}

function Harness({ initial = 1, onToolDown = () => undefined, limits, toggle }: HarnessProps) {
  const box = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(initial);
  const { pan, live, spaceHeld } = usePanZoom({ target: box, zoom, onZoomChange: setZoom, content: SIZE, viewport: SIZE, spacePans: true, limits, toggle });
  return (
    <div ref={box} data-testid="box" data-zoom={zoom} data-pan={`${pan.x},${pan.y}`} data-live={live} data-space={spaceHeld}>
      <div data-no-pan data-testid="tool" onPointerDown={onToolDown} />
      <button type="button" onClick={() => setZoom((z) => z * 2)}>
        Zoom in
      </button>
    </div>
  );
}

function setup(props: HarnessProps = {}) {
  render(<Harness {...props} />);
  const box = screen.getByTestId('box');
  box.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 300, right: 400, bottom: 300, x: 0, y: 0, toJSON: () => ({}) });
  const state = () => ({ zoom: Number(box.dataset.zoom), pan: (box.dataset.pan ?? '').split(',').map(Number), live: box.dataset.live === 'true' });
  const wheel = (init: WheelEventInit, target: Element = box) => {
    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ...init });
    act(() => void target.dispatchEvent(event));
    return event;
  };
  return { box, state, wheel };
}

const touch = (type: 'pointerDown' | 'pointerMove' | 'pointerUp', target: Element | Window, pointerId: number, clientX: number, clientY: number) =>
  fireEvent[type](target, { pointerId, pointerType: 'touch', clientX, clientY, button: 0, isPrimary: pointerId === 1 });

describe('usePanZoom', () => {
  it('zooms about the pointer with Ctrl + wheel and keeps the page from zooming', () => {
    const { state, wheel } = setup();
    const event = wheel({ deltaY: -100, ctrlKey: true, clientX: 300, clientY: 150 });
    expect(event.defaultPrevented).toBe(true);
    // A 25 % step; the point 100 px right of the centre stays under the pointer.
    expect(state().zoom).toBeCloseTo(1.25);
    expect(state().pan[0]).toBeCloseTo(-25);
    expect(state().pan[1]).toBeCloseTo(0);
  });

  it('leaves a plain wheel alone at fit and pans with it when zoomed', () => {
    const fitted = setup();
    expect(fitted.wheel({ deltaY: 40 }).defaultPrevented).toBe(false);
    expect(fitted.state().zoom).toBe(1);
    document.body.innerHTML = '';
    const zoomed = setup({ initial: 2 });
    expect(zoomed.wheel({ deltaY: 40, deltaX: -10 }).defaultPrevented).toBe(true);
    expect(zoomed.state().pan).toEqual([10, -40]);
    // Never past the picture's edge: 800 × 600 in 400 × 300 has 150 px of play up and down.
    zoomed.wheel({ deltaY: 1000 });
    expect(zoomed.state().pan[1]).toBe(-150);
  });

  it('pans by dragging only when zoomed, and not on a tool', () => {
    const { box, state } = setup({ initial: 2 });
    fireEvent.pointerDown(screen.getByTestId('tool'), { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(window, { pointerId: 1, pointerType: 'mouse', clientX: 140, clientY: 100 });
    fireEvent.pointerUp(window, { pointerId: 1, pointerType: 'mouse' });
    expect(state().pan).toEqual([0, 0]);
    fireEvent.pointerDown(box, { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(window, { pointerId: 1, pointerType: 'mouse', clientX: 130, clientY: 90 });
    expect(state()).toMatchObject({ pan: [30, -10], live: true });
    fireEvent.pointerUp(window, { pointerId: 1, pointerType: 'mouse' });
    expect(state().live).toBe(false);
  });

  it('does not pan by dragging at fit', () => {
    const { box, state } = setup();
    fireEvent.pointerDown(box, { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(window, { pointerId: 1, pointerType: 'mouse', clientX: 160, clientY: 100 });
    expect(state()).toMatchObject({ pan: [0, 0], live: false });
  });

  it('zooms and pans with a two-finger pinch whose second finger never reaches the tool', () => {
    const onToolDown = vi.fn();
    const { state } = setup({ onToolDown });
    const tool = screen.getByTestId('tool');
    touch('pointerDown', tool, 1, 100, 150);
    touch('pointerDown', tool, 2, 300, 150);
    expect(onToolDown).toHaveBeenCalledTimes(1);
    // The fingers twice as far apart, their midpoint 100 px to the right.
    touch('pointerMove', window, 2, 500, 150);
    expect(state().zoom).toBe(2);
    expect(state().pan).toEqual([100, 0]);
    expect(state().live).toBe(true);
    touch('pointerUp', window, 2, 500, 150);
    touch('pointerUp', window, 1, 100, 150);
    expect(state().live).toBe(false);
  });

  it('pans over a tool with Space held, without the tool seeing the drag', () => {
    const onToolDown = vi.fn();
    const { box, state } = setup({ initial: 2, onToolDown });
    act(() => void box.dispatchEvent(new PointerEvent('pointerenter')));
    fireEvent.keyDown(document.body, { key: ' ' });
    expect(box.dataset.space).toBe('true');
    fireEvent.pointerDown(screen.getByTestId('tool'), { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(window, { pointerId: 1, pointerType: 'mouse', clientX: 80, clientY: 100 });
    expect(onToolDown).not.toHaveBeenCalled();
    expect(state().pan).toEqual([-20, 0]);
    fireEvent.keyUp(document.body, { key: ' ' });
    expect(box.dataset.space).toBe('false');
  });

  it('toggles fit and 2× about the point with a double click', () => {
    const { box, state } = setup();
    fireEvent.pointerDown(box, { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 300, clientY: 150 });
    fireEvent.doubleClick(box, { clientX: 300, clientY: 150 });
    expect(state()).toMatchObject({ zoom: 2, pan: [-100, 0], live: false });
    fireEvent.doubleClick(box, { clientX: 300, clientY: 150 });
    expect(state()).toMatchObject({ zoom: 1, pan: [0, 0] });
  });

  it('toggles with a double tap', () => {
    const { box, state } = setup();
    for (let i = 0; i < 2; i++) {
      touch('pointerDown', box, 1, 200, 150);
      touch('pointerUp', window, 1, 200, 150);
    }
    expect(state().zoom).toBe(2);
  });

  it('zooms with Safari’s gesture events', () => {
    const { box, state } = setup();
    const gesture = (type: string, scale: number) => act(() => void box.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { scale, clientX: 200, clientY: 150 })));
    gesture('gesturestart', 1);
    gesture('gesturechange', 3);
    expect(state().zoom).toBe(3);
    gesture('gestureend', 3);
    expect(state().live).toBe(false);
  });

  it('keeps the centre when the zoom changes from outside', () => {
    const { box, state } = setup({ initial: 2 });
    fireEvent.pointerDown(box, { pointerId: 1, pointerType: 'mouse', button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(window, { pointerId: 1, pointerType: 'mouse', clientX: 140, clientY: 100 });
    fireEvent.pointerUp(window, { pointerId: 1, pointerType: 'mouse' });
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(state()).toMatchObject({ zoom: 4, pan: [80, 0] });
  });

  it('keeps a photo in its true-scale range and double-clicks to 100 %', () => {
    // A photo fitted at 25 %: 100 % is 4× fit and 800 % is 32× fit.
    const fit = 0.25;
    const { box, state, wheel } = setup({ limits: trueLimits(fit), toggle: (zoom) => toggleZoom(zoom, fit) });
    fireEvent.doubleClick(box, { clientX: 200, clientY: 150 });
    expect(state().zoom).toBe(oneToOne(fit));
    for (let i = 0; i < 40; i++) wheel({ deltaY: -100, ctrlKey: true, clientX: 200, clientY: 150 });
    expect(state().zoom).toBeCloseTo(32);
    fireEvent.doubleClick(box, { clientX: 200, clientY: 150 });
    expect(state().zoom).toBe(1);
    for (let i = 0; i < 5; i++) wheel({ deltaY: 100, ctrlKey: true, clientX: 200, clientY: 150 });
    expect(state().zoom).toBe(1);
  });
});
