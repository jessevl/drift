/**
 * @file solidPicture.test.ts
 * @description Tests the flat-colour check: a solid square is solid, a page with text-like noise is not, transparent pixels are ignored.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { isUniformPixels } from './solidPicture';

const fill = (rgba: [number, number, number, number], count: number): number[] => Array.from({ length: count }).flatMap(() => rgba);

describe('isUniformPixels', () => {
  it('finds one flat colour, even with a little noise', () => {
    expect(isUniformPixels(fill([217, 108, 94, 255], 256))).toBe(true);
    expect(isUniformPixels([...fill([217, 108, 94, 255], 255), 220, 110, 96, 255])).toBe(true);
  });
  it('does not take a page with content for flat', () => {
    expect(isUniformPixels([...fill([250, 249, 247, 255], 255), 30, 30, 30, 255])).toBe(false);
  });
  it('ignores transparent pixels and says no to nothing at all', () => {
    expect(isUniformPixels([...fill([0, 0, 0, 0], 4), ...fill([10, 20, 30, 255], 4)])).toBe(true);
    expect(isUniformPixels(fill([0, 0, 0, 0], 4))).toBe(false);
  });
});
