/**
 * @file pointerColor.test.ts
 * @description Tests that a user's pointer color is stable, comes from the hues, and keeps the white name readable.
 * Used by: vitest.
 */
import { describe, expect, it } from 'vitest';
import { contrastRatio } from '@frameer/lib/hues';
import { colorOf } from './pointerColor';

describe('colorOf', () => {
  it('is the same for a user every time', () => {
    expect(colorOf('user-a')).toEqual(colorOf('user-a'));
  });

  it('differs between some users', () => {
    const colors = new Set(['a', 'b', 'c', 'd', 'e', 'f'].map((user) => colorOf(`user-${user}`).background));
    expect(colors.size).toBeGreaterThan(1);
  });

  it('keeps a white name readable on every user color', () => {
    for (let i = 0; i < 60; i++) expect(contrastRatio(colorOf(`user-${i}`).background, '#ffffff')).toBeGreaterThanOrEqual(3);
  });
});
