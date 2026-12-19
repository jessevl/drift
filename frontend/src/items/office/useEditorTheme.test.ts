/**
 * @file useEditorTheme.test.ts
 * @description Tests how the app's theme preference becomes the editor's light or dark.
 */
import { describe, expect, it } from 'vitest';
import { resolveEditorTheme } from './useEditorTheme';

describe('resolveEditorTheme', () => {
  it('follows the system only when the preference is "system"', () => {
    expect(resolveEditorTheme('system', true)).toBe('dark');
    expect(resolveEditorTheme('system', false)).toBe('light');
    expect(resolveEditorTheme('light', true)).toBe('light');
    expect(resolveEditorTheme('dark', false)).toBe('dark');
  });
});
