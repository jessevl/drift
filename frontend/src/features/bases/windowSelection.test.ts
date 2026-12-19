/**
 * @file windowSelection.test.ts
 * @description The selection follows its lines when a window drops the rows before it or jumps, and goes when its focus is no longer loaded.
 */
import { describe, expect, it } from 'vitest';
import { shiftSelection } from './windowSelection';

const sel = (anchor: number, focus: number) => ({ anchor: { row: anchor, col: 1 }, focus: { row: focus, col: 2 } });

describe('shiftSelection', () => {
  it('moves the selection up by the rows dropped from the front of the window', () => {
    expect(shiftSelection(sel(1990, 1995), 0, 200)).toEqual(sel(1790, 1795));
  });

  it('keeps an unmoved selection as it is', () => {
    const s = sel(3, 4);
    expect(shiftSelection(s, 400, 400)).toBe(s);
  });

  it('clips the anchor and drops a selection whose focus is no longer loaded', () => {
    expect(shiftSelection(sel(100, 300), 0, 200)).toEqual(sel(0, 100));
    expect(shiftSelection(sel(5, 10), 0, 30_000)).toBeNull();
  });

  it('moves the selection down when a jump goes back', () => {
    expect(shiftSelection(sel(0, 0), 1000, 900)).toEqual(sel(100, 100));
  });
});
