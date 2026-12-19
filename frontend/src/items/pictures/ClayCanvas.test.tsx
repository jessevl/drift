/**
 * @file ClayCanvas.test.tsx
 * @description Tests for Frameer's ClayCanvas: it is hidden from assistive technology, paints once it has a size, repaints when its data changes, and leans toward the pointer unless it is not a living picture.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { ClayCanvas, type ClayDraw } from '@frameer/clay/ClayCanvas';

// jsdom has no 2D context; a stand-in that accepts every call is enough, the drawing itself is the scene's business.
const fakeContext = new Proxy({}, { get: () => vi.fn() }) as unknown as CanvasRenderingContext2D;

describe('ClayCanvas', () => {
  beforeEach(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => fakeContext as never);
  });
  afterEach(() => vi.restoreAllMocks());

  it('is decoration: hidden from assistive technology and marked for snapshot masks', () => {
    const { container } = render(<ClayCanvas draw={() => undefined} />);
    const canvas = container.querySelector('canvas');
    expect(canvas).toHaveAttribute('aria-hidden', 'true');
    expect(canvas).toHaveAttribute('data-clay');
  });

  it('paints with the frame size and the palette', () => {
    const draw = vi.fn<ClayDraw>();
    render(<ClayCanvas draw={draw} />);
    expect(draw).toHaveBeenCalled();
    const frame = draw.mock.calls[0]?.[1];
    expect(frame?.w).toBeGreaterThan(0);
    expect(frame?.h).toBeGreaterThan(0);
    expect(frame?.pal.g).toHaveLength(9);
    expect(frame?.reduced).toBe(false);
  });

  it('repaints when its data changes', () => {
    const draw = vi.fn<ClayDraw>();
    const { rerender } = render(<ClayCanvas draw={draw} version={1} />);
    const before = draw.mock.calls.length;
    rerender(<ClayCanvas draw={draw} version={2} />);
    expect(draw.mock.calls.length).toBeGreaterThan(before);
  });

  it('leans toward the pointer and back, unless it is not a living picture', () => {
    const { container, rerender } = render(<ClayCanvas draw={() => undefined} />);
    const canvas = container.querySelector('canvas') as HTMLCanvasElement;
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100, x: 0, y: 0, toJSON: () => ({}) });
    fireEvent.pointerMove(canvas, { clientX: 180, clientY: 20 });
    expect(canvas.style.transform).toContain('rotateY');
    fireEvent.pointerLeave(canvas);
    expect(canvas.style.transform).toBe('');
    rerender(<ClayCanvas draw={() => undefined} alive={false} />);
    fireEvent.pointerMove(canvas, { clientX: 180, clientY: 20 });
    expect(canvas.style.transform).toBe('');
  });
});
