/**
 * @file stripModel.test.ts
 * @description Tests the scrub model: reading meta.strip, the frame and time under a pointer, and the sprite's CSS position.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { clock, fractionAt, frameIndex, framePosition, frameSize, stripOf, timeAt } from './stripModel';

describe('stripOf', () => {
  it('reads a described strip and ignores anything malformed', () => {
    expect(stripOf({ strip: { frames: 16, duration: 12.5 } })).toEqual({ frames: 16, duration: 12.5 });
    expect(stripOf({ strip: { frames: 1, duration: 12 } })).toBeNull();
    expect(stripOf({ strip: { frames: 16 } })).toBeNull();
    expect(stripOf({})).toBeNull();
    expect(stripOf(null)).toBeNull();
  });
});

describe('pointer to frame', () => {
  it('maps the pointer across the tile onto whole frames and clamps at the edges', () => {
    expect(fractionAt(150, 100, 200)).toBe(0.25);
    expect(fractionAt(50, 100, 200)).toBe(0);
    expect(fractionAt(999, 100, 200)).toBe(1);
    expect(frameIndex(0, 16)).toBe(0);
    expect(frameIndex(0.5, 16)).toBe(8);
    expect(frameIndex(1, 16)).toBe(15);
  });
  it('slides the sprite one frame at a time when the frame and tile have the same shape', () => {
    const image = { width: 16 * 160, height: 90 };
    expect(framePosition(0, 16, image, { width: 320, height: 180 })).toEqual({ backgroundSize: '5120px 180px', backgroundPosition: '0px 0px' });
    expect(framePosition(3, 16, image, { width: 320, height: 180 }).backgroundPosition).toBe('-960px 0px');
  });
  it('covers the tile like the poster: a portrait frame in a landscape tile is cropped, not squashed', () => {
    // 90 x 160 frames in a 320 x 180 tile: scaled to 320 wide (x 3.556), 568.9 tall, centred vertically.
    const style = framePosition(1, 16, { width: 16 * 90, height: 160 }, { width: 320, height: 180 });
    expect(style.backgroundSize).toBe('5120px 568.89px');
    expect(style.backgroundPosition).toBe('-320px -194.44px');
  });
  it('gives the time under the pointer', () => {
    expect(timeAt(0.5, 60)).toBe(30);
    expect(timeAt(0, 16, 16)).toBe(0.5);
    expect(clock(7.9)).toBe('0:07');
    expect(clock(3723)).toBe('1:02:03');
  });
});

describe('frameSize', () => {
  it('puts the long side at 160 px', () => {
    expect(frameSize(1920, 1080)).toEqual({ width: 160, height: 90 });
    expect(frameSize(1080, 1920)).toEqual({ width: 90, height: 160 });
    expect(frameSize(0, 0).width).toBe(160);
  });
});
