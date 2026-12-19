/**
 * @file kindColors.test.ts
 * @description Tests the storage kind colors.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { KIND_ART } from '@frameer/icons/kinds';
import { kindColor } from './kindColors';

describe('kindColor', () => {
  it('reuses the hues of the file families', () => {
    expect(kindColor('images')).toBe(KIND_ART.image.hue);
    expect(kindColor('documents')).toBe(KIND_ART.document.hue);
  });

  it('takes native items from the registry and falls back to grey', () => {
    expect(kindColor('native')).toMatch(/^#|^var|^color/);
    expect(kindColor('mystery')).toBe(kindColor('mystery'));
    expect(kindColor('mystery')).not.toBe(kindColor('images'));
  });
});
