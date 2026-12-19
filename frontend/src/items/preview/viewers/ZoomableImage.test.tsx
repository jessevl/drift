/**
 * @file ZoomableImage.test.tsx
 * @description Tests the zoomable image: a quarter turn is a CSS rotation, zoom stays in the same transform, and the picture on the server is untouched; Ctrl + wheel zooms and a plain wheel at fit does not, a double click goes to 2×, and only a gesture moves the picture without a transition. A photo with its original's size is fitted from that size (whatever rendition loads), reports its true scale at fit and double-clicks to 100 %.
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toggleZoom } from '../trueZoom';
import { FRAME_PX } from '../pictureOverlay';
import { ZoomableImage } from './ImageViewer';

const show = (rotation: number, zoom = 1) => render(<ZoomableImage src="/x.png" alt="x" zoom={zoom} onZoomChange={vi.fn()} onError={vi.fn()} testId="img" rotation={rotation} />);

describe('ZoomableImage rotation', () => {
  it('does not rotate by default', () => {
    show(0);
    expect(screen.getByTestId('img').style.transform).toContain('rotate(0deg)');
  });

  it('turns the picture by the given degrees and keeps the zoom', () => {
    show(90, 2);
    const transform = screen.getByTestId('img').style.transform;
    expect(transform).toContain('scale(2)');
    expect(transform).toContain('rotate(90deg)');
  });
});

describe('ZoomableImage gestures', () => {
  const zoomable = (zoom = 1) => {
    const onZoomChange = vi.fn();
    render(<ZoomableImage src="/x.png" alt="x" zoom={zoom} onZoomChange={onZoomChange} onError={vi.fn()} testId="img" />);
    const box = screen.getByTestId('img-box');
    const wheel = (init: WheelEventInit) => {
      const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: 0, clientY: 0, ...init });
      act(() => void box.dispatchEvent(event));
      return event;
    };
    return { onZoomChange, box, wheel };
  };

  it('zooms with Ctrl + wheel and leaves a plain wheel at fit to the page', () => {
    // A plain wheel only pans a zoomed picture, so the page scrolls.
    const { onZoomChange, wheel } = zoomable();
    expect(wheel({ deltaY: -100 }).defaultPrevented).toBe(false);
    expect(onZoomChange).not.toHaveBeenCalled();
    expect(wheel({ deltaY: -100, ctrlKey: true }).defaultPrevented).toBe(true);
    expect(onZoomChange).toHaveBeenCalledWith(expect.closeTo(1.25, 5));
  });

  it('goes to 2× with a double click and eases there', () => {
    const { onZoomChange, box } = zoomable();
    fireEvent.doubleClick(box);
    expect(onZoomChange).toHaveBeenCalledWith(2);
    expect(screen.getByTestId('img').style.transition).toContain('var(--dur-base)');
  });
});

describe('ZoomableImage true scale', () => {
  // jsdom lays nothing out: the box is 1000 × 800 CSS px plus the frame, and an element sized by style is that size.
  const offsetOf = (dimension: 'width' | 'height') =>
    function (this: HTMLElement) {
      if (this.dataset.testid === 'img-box') return dimension === 'width' ? 1000 + FRAME_PX : 800 + FRAME_PX;
      return parseFloat(this.style[dimension]) || 0;
    };
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(offsetOf('width'));
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(offsetOf('height'));
    vi.stubGlobal('devicePixelRatio', 2);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('fits the original’s size, counts its pixels for the true scale and double-clicks to 100 %', () => {
    const onFitScale = vi.fn();
    const onZoomChange = vi.fn();
    // The loaded picture is a 1600 px rendition of a 4000 × 3000 original.
    render(
      <ZoomableImage src="/l.jpg" alt="x" zoom={1} onZoomChange={onZoomChange} onError={vi.fn()} testId="img" original={{ width: 4000, height: 3000 }} onFitScale={onFitScale} toggle={(zoom) => toggleZoom(zoom, 0.5)} />,
    );
    const img = screen.getByTestId('img');
    Object.defineProperty(img, 'naturalWidth', { value: 1600 });
    Object.defineProperty(img, 'naturalHeight', { value: 1200 });
    fireEvent.load(img);
    // 1000 × 750 picture pixels plus the frame; on a 2× screen that is 2000 of the original's 4000 pixels: 50 %.
    expect(img.style.width).toBe(`${1000 + FRAME_PX}px`);
    expect(img.style.height).toBe(`${750 + FRAME_PX}px`);
    expect(onFitScale).toHaveBeenLastCalledWith(0.5);
    fireEvent.doubleClick(screen.getByTestId('img-box'));
    expect(onZoomChange).toHaveBeenCalledWith(2);
  });
});
