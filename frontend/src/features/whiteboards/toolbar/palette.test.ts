/**
 * @file palette.test.ts
 * @description Tests the whiteboard swatches: the ten hues plus the default stroke and "no fill", the dark-canvas preview of a value, and that a hue fill brings its stroke along.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { HUES } from '@frameer/lib/hues';
import { DEFAULT_STROKE, FILL_SWATCHES, STROKE_SWATCHES, strokeForFill, throughDarkFilter } from './palette';

describe('whiteboard palette', () => {
  it('offers the default and the ten hues for strokes, and no fill plus the ten hues for fills', () => {
    expect(STROKE_SWATCHES.map((s) => s.label)).toEqual(['Default', ...HUES.map((h) => h.label)]);
    expect(FILL_SWATCHES.map((s) => s.label)).toEqual(['No fill', ...HUES.map((h) => h.label)]);
    expect(STROKE_SWATCHES[0]?.value).toBe(DEFAULT_STROKE);
  });

  it('stores light-mode hex values from the hue table', () => {
    expect(FILL_SWATCHES.find((s) => s.label === 'Blue')?.value).toBe('#dce8f7');
    expect(STROKE_SWATCHES.find((s) => s.label === 'Blue')?.value).toBe('#3f7fd1');
  });

  it('previews a value through the canvas dark filter', () => {
    const white = throughDarkFilter('#ffffff');
    expect(parseInt(white.slice(1, 3), 16)).toBeLessThan(40);
    const black = throughDarkFilter('#000000');
    expect(parseInt(black.slice(1, 3), 16)).toBeGreaterThan(200);
  });

  it('brings the stroke of a hue fill along, and nothing for other backgrounds', () => {
    expect(strokeForFill('#DCE8F7')).toBe('#3f7fd1');
    expect(strokeForFill('transparent')).toBeUndefined();
    expect(strokeForFill('#123456')).toBeUndefined();
  });
});
