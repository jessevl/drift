/**
 * @file PhotoStage.test.tsx
 * @description The editor's stage zooms by resizing the photo's box (so the tools' maths and pins stay as they are), centred at fit and panned within the stage; Ctrl + wheel zooms it, and the zoom pill shows the percentage and goes back to fit.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PhotoStage } from './PhotoStage';

// The stage is 1000 × 700; the picture 2000 × 1000 fits it at 952 × 476 inside the 24 px padding.
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(700);
});
afterEach(() => vi.restoreAllMocks());

function show(zoom: number) {
  const onZoomChange = vi.fn();
  render(<PhotoStage after={createRef()} before={createRef()} size={[2000, 1000]} mode="edited" showOriginal={false} name="x" padding={24} zoom={zoom} onZoomChange={onZoomChange} />);
  return { onZoomChange, box: screen.getByTestId('photo-stage') };
}

describe('PhotoStage zoom', () => {
  it('centres the fitted photo and shows no zoom pill at fit', () => {
    const { box } = show(1);
    expect(box.style.width).toBe('952px');
    expect(box.style.left).toBe('24px');
    expect(screen.queryByTestId('photo-zoom')).toBeNull();
  });

  it('enlarges the box itself when zoomed, and the pill goes back to fit', () => {
    const { box, onZoomChange } = show(2);
    expect(box.style.width).toBe('1904px');
    expect(box.style.height).toBe('952px');
    expect(box.style.left).toBe('-452px');
    const pill = screen.getByRole('button', { name: 'Zoom 200%. Back to fit' });
    fireEvent.click(pill);
    expect(onZoomChange).toHaveBeenCalledWith(1);
  });

  it('zooms with Ctrl + wheel over the stage', () => {
    const { onZoomChange } = show(1);
    const event = new WheelEvent('wheel', { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -100 });
    act(() => void screen.getByTestId('photo-stage-area').dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
    expect(onZoomChange).toHaveBeenCalledWith(expect.closeTo(1.25, 5));
  });
});
