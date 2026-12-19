/**
 * @file pictureOverlay.test.ts
 * @description Tests the overlay maths of a fitted, panned, zoomed and turned picture: the framed image's size at fit, the picture's pixels inside the framed image, where they are on screen, and the fraction of the upright picture under a point.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { FRAME_PX, fitPicture, fittedFrame, fractionAt, pictureOnScreen } from './pictureOverlay';

const BOX = { left: 100, top: 50, width: 1000, height: 600 };
const PICTURE = { width: 800, height: 500 };
const close = (actual: { x: number; y: number }, x: number, y: number) => {
  expect(actual.x).toBeCloseTo(x, 6);
  expect(actual.y).toBeCloseTo(y, 6);
};

describe('fittedFrame', () => {
  it('fills the room with a large picture, frame included, whatever rendition is loaded', () => {
    // A 4000 × 3000 original in a room of 1000 × 800 plus the frame: the picture is 1000 × 750 inside the frame.
    expect(fittedFrame({ width: 4000, height: 3000 }, { width: 1000 + FRAME_PX, height: 800 + FRAME_PX })).toEqual({ width: 1000 + FRAME_PX, height: 750 + FRAME_PX });
    expect(fittedFrame({ width: 3000, height: 4000 }, { width: 1000 + FRAME_PX, height: 800 + FRAME_PX })).toEqual({ width: 600 + FRAME_PX, height: 800 + FRAME_PX });
  });

  it('never blows up a small picture past one of its pixels per CSS pixel', () => {
    expect(fittedFrame({ width: 240, height: 240 }, { width: 1000 + FRAME_PX, height: 800 + FRAME_PX })).toEqual({ width: 240 + FRAME_PX, height: 240 + FRAME_PX });
  });

  it('is unknown without a size or room', () => {
    expect(fittedFrame({ width: 0, height: 0 }, { width: 1000 + FRAME_PX, height: 800 + FRAME_PX })).toBeNull();
    expect(fittedFrame({ width: 400, height: 300 }, { width: FRAME_PX, height: FRAME_PX })).toBeNull();
  });
});

describe('fitPicture', () => {
  it('takes the frame off the image box', () => {
    expect(fitPicture({ width: 800 + FRAME_PX, height: 500 + FRAME_PX }, { width: 1600, height: 1000 })).toEqual(PICTURE);
  });

  it('fits the picture’s shape inside a box of another shape', () => {
    expect(fitPicture({ width: 800 + FRAME_PX, height: 800 + FRAME_PX }, { width: 1600, height: 1000 })).toEqual({ width: 800, height: 500 });
    expect(fitPicture({ width: 800 + FRAME_PX, height: 800 + FRAME_PX }, { width: 900, height: 1400 })).toEqual({ width: (800 * 900) / 1400, height: 800 });
  });

  it('is the inner box without a known shape, and nothing before it is measured', () => {
    expect(fitPicture({ width: 400 + FRAME_PX, height: 300 + FRAME_PX }, null)).toEqual({ width: 400, height: 300 });
    expect(fitPicture({ width: 0, height: 0 }, { width: 4, height: 3 })).toEqual({ width: 0, height: 0 });
  });
});

describe('pictureOnScreen', () => {
  it('is centred in the box at fit', () => {
    expect(pictureOnScreen(BOX, PICTURE, { x: 0, y: 0 }, 1, 0)).toEqual({ left: 200, top: 100, width: 800, height: 500 });
  });

  it('grows about the centre with the zoom and moves with the pan', () => {
    expect(pictureOnScreen(BOX, PICTURE, { x: -100, y: 40 }, 2, 0)).toEqual({ left: -300, top: -110, width: 1600, height: 1000 });
  });

  it('swaps its sides on a quarter turn', () => {
    expect(pictureOnScreen(BOX, PICTURE, { x: 0, y: 0 }, 1, 90)).toEqual({ left: 350, top: -50, width: 500, height: 800 });
  });
});

describe('fractionAt', () => {
  it('maps the corners and the centre at fit', () => {
    const at = pictureOnScreen(BOX, PICTURE, { x: 0, y: 0 }, 1, 0);
    close(fractionAt({ x: 200, y: 100 }, at, 0), 0, 0);
    close(fractionAt({ x: 1000, y: 600 }, at, 0), 1, 1);
    close(fractionAt({ x: 600, y: 350 }, at, 0), 0.5, 0.5);
  });

  it('finds the same point of the photo after zooming and panning', () => {
    // A face box's top left corner at (0.25, 0.3): at 2× panned by (-100, 40) it is on screen at -300 + 0.25 × 1600, -110 + 0.3 × 1000.
    const at = pictureOnScreen(BOX, PICTURE, { x: -100, y: 40 }, 2, 0);
    close(fractionAt({ x: 100, y: 190 }, at, 0), 0.25, 0.3);
    // The picture's centre is the box's centre moved by the pan.
    close(fractionAt({ x: 500, y: 390 }, at, 0), 0.5, 0.5);
  });

  it('turns back a quarter, a half and three quarters turn', () => {
    // The picture's top left corner goes to the top right, bottom right, bottom left of the turned rectangle.
    for (const [rotation, corner] of [
      [90, { x: 850, y: -50 }],
      [180, { x: 1000, y: 600 }],
      [270, { x: 350, y: 750 }],
    ] as const) {
      close(fractionAt(corner, pictureOnScreen(BOX, PICTURE, { x: 0, y: 0 }, 1, rotation), rotation), 0, 0);
    }
  });

  it('reports points outside the picture beyond 0..1, and nothing for an unmeasured picture', () => {
    const at = pictureOnScreen(BOX, PICTURE, { x: 0, y: 0 }, 1, 0);
    close(fractionAt({ x: 100, y: 50 }, at, 0), -0.125, -0.1);
    expect(fractionAt({ x: 1, y: 1 }, { left: 0, top: 0, width: 0, height: 0 }, 0)).toEqual({ x: 0, y: 0 });
  });
});
