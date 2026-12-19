/**
 * @file sectionTint.test.ts
 * @description Tests that a section color becomes a token-based tint and no color gives none.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { sectionTintStyle } from './sectionTint';

describe('sectionTintStyle', () => {
  it('mixes the color into the paper token', () => {
    expect(sectionTintStyle('blue')).toEqual({ backgroundColor: 'color-mix(in srgb, var(--hue-blue-stroke) 9%, var(--paper))' });
  });
  it('is undefined without a color', () => {
    expect(sectionTintStyle(undefined)).toBeUndefined();
    expect(sectionTintStyle('')).toBeUndefined();
  });
});
