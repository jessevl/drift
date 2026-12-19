/**
 * @file editorColors.test.ts
 * @description Unit tests for resolving a stored table color to a tint (hue fill) and its text (hue ink), including older stored names and the softer column strength.
 */
import { describe, expect, it } from 'vitest';
import { resolveColor } from './editorColors';

describe('resolveColor', () => {
  it('gives the hue fill and ink as theme-following tokens', () => {
    expect(resolveColor('green')).toEqual({ bg: 'var(--hue-green-fill)', text: 'var(--hue-green-ink)' });
  });

  it('reads the former Title Case names and css colors as the nearest hue', () => {
    expect(resolveColor('Green')).toEqual(resolveColor('green'));
    expect(resolveColor('Yellow')?.bg).toBe('var(--hue-yellow-fill)');
    expect(resolveColor('#ff0000')?.bg).toBe('var(--hue-red-fill)');
  });

  it('runs a column tint at 55% so a tinted row wins where they cross', () => {
    expect(resolveColor('blue', true)?.bg).toBe('color-mix(in srgb, var(--hue-blue-fill) 55%, transparent)');
  });

  it('knows nothing of empty or unreadable colors', () => {
    expect(resolveColor(null)).toBeNull();
    expect(resolveColor('')).toBeNull();
    expect(resolveColor('not-a-color')).toBeNull();
  });
});
