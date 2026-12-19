/**
 * @file wheelMath.test.ts
 * @description The colour wheel's arithmetic: a point as hue and strength and back, Shift's constraint to the starting hue, the keyboard, and the conic gradient's orientation.
 */
import { describe, expect, it } from 'vitest';
import { constrainToHue, pointOf, polarOf, wheelGradient, wheelKey } from './wheelMath';

const none = { shiftKey: false, altKey: false };

describe('polarOf', () => {
  it('puts hue 0 to the right and 90 straight up (counter-clockwise, as OkLCh)', () => {
    expect(polarOf(50, 0, 100)).toEqual({ h: 0, c: 50 });
    expect(polarOf(0, -100, 100)).toEqual({ h: 90, c: 100 });
    expect(polarOf(-30, 0, 100)).toEqual({ h: 180, c: 30 });
    expect(polarOf(0, 40, 100)).toEqual({ h: 270, c: 40 });
  });

  it('stops the strength at the rim and reads the centre as no colour', () => {
    expect(polarOf(300, 0, 100).c).toBe(100);
    expect(polarOf(0, 0, 100)).toEqual({ h: 0, c: 0 });
  });

  it('round-trips with pointOf', () => {
    for (const v of [
      { h: 30, c: 40 },
      { h: 217, c: 54 },
      { h: 300, c: 100 },
    ]) {
      const p = pointOf(v, 92);
      expect(polarOf(p.x, p.y, 92)).toEqual(v);
    }
  });
});

describe('constrainToHue', () => {
  it('keeps the hue and follows the pointer along it', () => {
    expect(constrainToHue(10, -60, 100, 90)).toEqual({ h: 90, c: 60 });
    // Pointing the other way gives no colour rather than the opposite hue.
    expect(constrainToHue(0, 60, 100, 90)).toEqual({ h: 90, c: 0 });
  });
});

describe('wheelKey', () => {
  it('turns the hue with left and right and wraps round', () => {
    expect(wheelKey('ArrowRight', none, { h: 359, c: 20 })).toEqual({ h: 0, c: 20 });
    expect(wheelKey('ArrowLeft', { shiftKey: true, altKey: false }, { h: 5, c: 20 })).toEqual({ h: 355, c: 20 });
  });

  it('changes the strength with up and down, clamped', () => {
    expect(wheelKey('ArrowUp', { shiftKey: true, altKey: false }, { h: 40, c: 95 })).toEqual({ h: 40, c: 100 });
    expect(wheelKey('ArrowDown', none, { h: 40, c: 0 })).toEqual({ h: 40, c: 0 });
  });

  it('resets with Home and ignores other keys', () => {
    expect(wheelKey('Home', none, { h: 40, c: 30 })).toEqual({ h: 0, c: 0 });
    expect(wheelKey('Enter', none, { h: 40, c: 30 })).toBeNull();
  });
});

describe('wheelGradient', () => {
  it('starts the conic at hue 90 (the top) and fades to grey in the middle', () => {
    const g = wheelGradient();
    expect(g).toMatch(/^radial-gradient\(closest-side, oklch\(0\.7 0 0\)/);
    expect(g).toContain('oklch(0.7 0.15 90) 0deg');
    expect(g).toContain('oklch(0.7 0.15 0) 90deg');
  });
});
