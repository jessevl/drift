/**
 * @file tagColor.test.ts
 * @description Tests the tag color hash (stable, case-insensitive, spread over the palettes) and that a tag's colors are hue variables.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { TAG_PALETTE_COUNT, normalizeTag, tagColors, tagHue, tagPalette } from './tagColor';

describe('tagPalette', () => {
  it('is stable and within the palette range', () => {
    expect(tagPalette('work')).toBe(tagPalette('work'));
    for (const tag of ['work', 'home', 'urgent', 'ideas', 'ä', '🔥', '']) {
      const index = tagPalette(tag);
      expect(index).toBeGreaterThanOrEqual(0);
      expect(index).toBeLessThan(TAG_PALETTE_COUNT);
    }
  });

  it('ignores case, surrounding spaces and Unicode forms', () => {
    expect(normalizeTag('  Work ')).toBe('work');
    expect(tagPalette(' WORK ')).toBe(tagPalette('work'));
    expect(tagPalette('café')).toBe(tagPalette('café'));
  });

  it('spreads many tags over every palette', () => {
    const used = new Set(Array.from({ length: 200 }, (_, i) => tagPalette(`tag-${i}`)));
    expect(used.size).toBe(TAG_PALETTE_COUNT);
  });

  it('returns variable references for the chosen palette', () => {
    const hue = tagHue('work');
    expect(tagColors('Work')).toEqual({ background: `var(--hue-${hue}-fill)`, color: `var(--hue-${hue}-ink)` });
  });
});
