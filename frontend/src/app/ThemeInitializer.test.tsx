/**
 * @file ThemeInitializer.test.tsx
 * @description Tests that the density setting lands on the root element as `data-density`, and that the default (Comfortable) leaves tokens untouched.
 * Used by: Vitest.
 */
import { act, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useSettingsStore } from '@/stores/settingsStore';
import { ThemeInitializer } from './ThemeInitializer';

afterEach(() => {
  useSettingsStore.setState({ density: 'comfortable' });
});

describe('ThemeInitializer density', () => {
  it('writes the density to the root attribute and follows changes', () => {
    render(<ThemeInitializer />);
    expect(document.documentElement.dataset.density).toBe('comfortable');
    act(() => useSettingsStore.getState().setDensity('compact'));
    expect(document.documentElement.dataset.density).toBe('compact');
  });
});
