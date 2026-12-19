/**
 * @file cover.test.ts
 * @description Tests reading a cover from whatever the server holds.
 */
import { describe, expect, it } from 'vitest';
import { clampOffset, COVER_WAVES, parseCover, wavePalette } from './cover';

describe('parseCover', () => {
  it('reads waves by name and images by reference', () => {
    expect(parseCover({ kind: 'waves', value: 'ocean' })).toEqual({ kind: 'waves', value: 'ocean' });
    expect(parseCover({ kind: 'image', src: `asset:${'a'.repeat(64)}`, attribution: 'Photo by Ann' })).toEqual({ kind: 'image', src: `asset:${'a'.repeat(64)}`, attribution: 'Photo by Ann' });
  });

  it('keeps a focal offset inside 0..100 and drops the centered one', () => {
    const src = `asset:${'a'.repeat(64)}`;
    expect(parseCover({ kind: 'image', src, offsetY: 20 })).toEqual({ kind: 'image', src, offsetY: 20 });
    expect(parseCover({ kind: 'image', src, offsetY: 400 })).toEqual({ kind: 'image', src, offsetY: 100 });
    expect(parseCover({ kind: 'image', src, offsetY: 50 })).toEqual({ kind: 'image', src });
    expect(parseCover({ kind: 'image', src, offsetY: 'x' })).toEqual({ kind: 'image', src });
    expect(clampOffset(33.349)).toBe(33.3);
  });

  it('maps old gradient covers to the nearest wave', () => {
    expect(parseCover({ kind: 'gradient', value: 'dawn' })).toEqual({ kind: 'waves', value: 'coral' });
    expect(parseCover({ kind: 'gradient', value: 'dusk' })).toEqual({ kind: 'waves', value: 'mist' });
    expect(parseCover({ kind: 'gradient', value: 'gradient-3' })).toEqual({ kind: 'waves', value: 'sunset' });
  });

  it('is no cover for anything else', () => {
    for (const raw of [null, undefined, '', 'dawn', {}, { kind: 'gradient', value: 'nonsense' }, { kind: 'waves', value: 'nope' }, { kind: 'image' }, { kind: 'image', src: '' }, []]) {
      expect(parseCover(raw)).toBeNull();
    }
  });

  it('knows its wave palettes, the colorful ones included', () => {
    expect(COVER_WAVES.length).toBeGreaterThanOrEqual(10);
    expect(new Set(COVER_WAVES.map((w) => w.id)).size).toBe(COVER_WAVES.length);
    expect(wavePalette('ocean')?.back).toBe('#667eea');
    expect(wavePalette('nope')).toBeUndefined();
  });
});
