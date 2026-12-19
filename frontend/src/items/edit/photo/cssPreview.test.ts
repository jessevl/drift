/**
 * @file cssPreview.test.ts
 * @description Tests of the instant CSS stand-in for a slider drag: exposure is a brightness of two to the power of the stops, contrast and colour follow, an unchanged recipe has none.
 */
import { describe, expect, it } from 'vitest';
import { defaultRecipe } from './engine/recipe';
import { cssPreviewFilter } from './cssPreview';

describe('cssPreviewFilter', () => {
  it('is empty while nothing that the filter can show has moved', () => {
    const r = defaultRecipe();
    expect(cssPreviewFilter(r, r)).toBe('');
  });

  it('turns one stop of exposure into twice the brightness', () => {
    const r = defaultRecipe();
    const next = { ...r, light: { ...r.light, exposure: 1 } };
    expect(cssPreviewFilter(r, next)).toBe('brightness(2)');
    expect(cssPreviewFilter(next, r)).toBe('brightness(0.5)');
  });

  it('adds contrast and saturation when they move', () => {
    const r = defaultRecipe();
    const next = { ...r, light: { ...r.light, contrast: 25 }, color: { ...r.color, saturation: -50 } };
    expect(cssPreviewFilter(r, next)).toBe('contrast(1.2) saturate(0.5)');
  });
});
