/**
 * @file valueMath.test.ts
 * @description The tactile controls' arithmetic: clamping and rounding, the keyboard's steps, the fine drag, the detent at rest, the ruler's ticks, typed values, the readout's format and the phone's value rings.
 */
import { describe, expect, it } from 'vitest';
import { decimalsOf, detent, dragScale, formatValue, fraction, keyValue, niceStep, parseTyped, ringShare, rulerTicks, settle, snapToStep } from './valueMath';

const bipolar = { min: -100, max: 100, step: 1 };
const exposure = { min: -5, max: 5, step: 0.05 };
const none = { shiftKey: false, altKey: false };

describe('rounding', () => {
  it('knows how many decimals a step needs', () => {
    expect(decimalsOf(1)).toBe(0);
    expect(decimalsOf(0.05)).toBe(2);
    expect(decimalsOf(0.1)).toBe(1);
  });

  it('settles a value into the range at the step precision, one more digit when fine', () => {
    expect(settle(130, bipolar)).toBe(100);
    expect(settle(12.6, bipolar)).toBe(13);
    expect(settle(12.64, bipolar, true)).toBe(12.6);
    expect(settle(0.12345, exposure)).toBe(0.12);
  });

  it('snaps to the step grid', () => {
    expect(snapToStep(0.37, exposure)).toBe(0.35);
    expect(snapToStep(-7.6, bipolar)).toBe(-8);
  });
});

describe('keyValue', () => {
  it('moves one step with the arrows and ten with Shift', () => {
    expect(keyValue('ArrowRight', none, bipolar, 5, 0)).toBe(6);
    expect(keyValue('ArrowDown', none, bipolar, 5, 0)).toBe(4);
    expect(keyValue('ArrowUp', { shiftKey: true, altKey: false }, bipolar, 5, 0)).toBe(15);
    expect(keyValue('ArrowLeft', none, exposure, 0, 0)).toBe(-0.05);
  });

  it('moves a tenth of the range with PageUp and PageDown, clamped', () => {
    expect(keyValue('PageUp', none, bipolar, 0, 0)).toBe(20);
    expect(keyValue('PageDown', none, bipolar, -95, 0)).toBe(-100);
    expect(keyValue('PageUp', none, exposure, 0, 0)).toBe(1);
  });

  it('goes back to rest with Home and leaves other keys alone', () => {
    expect(keyValue('Home', none, { min: 0, max: 100, step: 1 }, 80, 50)).toBe(50);
    expect(keyValue('End', none, bipolar, 3, 0)).toBeNull();
    expect(keyValue('a', none, bipolar, 3, 0)).toBeNull();
  });
});

describe('drags', () => {
  it('is ten times finer with Shift or Alt', () => {
    expect(dragScale(none)).toBe(1);
    expect(dragScale({ shiftKey: true, altKey: false })).toBe(0.1);
    expect(dragScale({ shiftKey: false, altKey: true })).toBe(0.1);
  });

  it('holds at rest inside the detent and lets go outside it', () => {
    expect(detent(1.5, 0, 2)).toEqual({ value: 0, snapped: true });
    expect(detent(-2, 0, 2)).toEqual({ value: 0, snapped: true });
    expect(detent(2.5, 0, 2)).toEqual({ value: 2.5, snapped: false });
    expect(detent(51, 50, 2).value).toBe(50);
  });

  it('places a value along its range', () => {
    expect(fraction(0, bipolar)).toBe(0.5);
    expect(fraction(-200, bipolar)).toBe(0);
    expect(fraction(5, exposure)).toBe(1);
  });
});

describe('the ruler', () => {
  it('rounds up to 1, 2, 5 numbers', () => {
    expect(niceStep(0.37)).toBe(0.5);
    expect(niceStep(3)).toBe(5);
    expect(niceStep(12)).toBe(20);
    expect(niceStep(1)).toBe(1);
  });

  it('keeps minor ticks at least 9 px apart, never finer than the step, with a major every fifth', () => {
    for (const r of [bipolar, exposure, { min: -45, max: 45, step: 0.1 }]) {
      for (const width of [200, 290, 390]) {
        const t = rulerTicks(r, width);
        expect(t.minor * t.pxPerUnit).toBeGreaterThanOrEqual(9 - 1e-9);
        expect(t.minor).toBeGreaterThanOrEqual(r.step);
        expect(t.major).toBeCloseTo(t.minor * 5);
      }
    }
  });

  it('makes the whole range about 2.4 viewports long', () => {
    const t = rulerTicks(bipolar, 300);
    expect(200 * t.pxPerUnit).toBeCloseTo(720);
  });
});

describe('typed values', () => {
  it('reads signs, commas and units', () => {
    expect(parseTyped('−12')).toBe(-12);
    expect(parseTyped('+0.35')).toBe(0.35);
    expect(parseTyped(' 3,5° ')).toBe(3.5);
    expect(parseTyped('40%')).toBe(40);
    expect(parseTyped('.5')).toBe(0.5);
  });

  it('refuses what is not a number', () => {
    expect(parseTyped('')).toBeNull();
    expect(parseTyped('abc')).toBeNull();
    expect(parseTyped('1-2')).toBeNull();
  });
});

describe('formatValue', () => {
  it('signs a value as the design writes it unless the control formats its own', () => {
    expect(formatValue({}, -56)).toBe('−56');
    expect(formatValue({}, 8)).toBe('+8');
    expect(formatValue({}, 0)).toBe('0');
    expect(formatValue({ format: (v) => `${v}°` }, 4)).toBe('4°');
  });
});

describe('ringShare', () => {
  it('measures each side of rest against its own end', () => {
    expect(ringShare({ min: -100, max: 100 }, 50)).toBe(0.5);
    expect(ringShare({ min: -100, max: 100 }, -25)).toBe(-0.25);
    expect(ringShare({ min: 0, max: 100, rest: 25 }, 25)).toBe(0);
    expect(ringShare({ min: 0, max: 100, rest: 25 }, 0)).toBe(-1);
    expect(ringShare({ min: 0, max: 100, rest: 25 }, 100)).toBe(1);
  });
});
