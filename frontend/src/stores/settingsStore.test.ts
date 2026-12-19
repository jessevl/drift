/**
 * @file settingsStore.test.ts
 * @description Tests the settings store: defaults, changes, reset, and that it persists under the drift-settings key.
 * Ported from planneer@a73f6b2:frontend/src/stores/settingsStore.test.ts
 *
 * Used by: Vitest.
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { useSettingsStore } from './settingsStore';

describe('settingsStore', () => {
  beforeEach(() => {
    useSettingsStore.getState().resetSettings();
  });

  describe('theme', () => {
    it('defaults to the system theme', () => {
      expect(useSettingsStore.getState().theme).toBe('system');
    });

    it.each(['light', 'dark', 'system'] as const)('sets the theme to %s', (theme) => {
      useSettingsStore.getState().setTheme('dark');
      useSettingsStore.getState().setTheme(theme);
      expect(useSettingsStore.getState().theme).toBe(theme);
    });
  });

  describe('persisted glyphStyle from version 1', () => {
    it('is dropped when the stored settings are migrated', async () => {
      localStorage.setItem('drift-settings', JSON.stringify({ state: { theme: 'dark', glyphStyle: 'vivid', sidebar: { recentItemsCount: 8 } }, version: 1 }));
      await useSettingsStore.persist.rehydrate();
      expect(useSettingsStore.getState()).toMatchObject({ theme: 'dark', sidebar: { recentItemsCount: 8 } });
      expect(useSettingsStore.getState()).not.toHaveProperty('glyphStyle');
    });
  });

  describe('sidebar', () => {
    it('lists five recent items by default and changes the count', () => {
      expect(useSettingsStore.getState().sidebar.recentItemsCount).toBe(5);
      useSettingsStore.getState().setSidebarSettings({ recentItemsCount: 12 });
      expect(useSettingsStore.getState().sidebar.recentItemsCount).toBe(12);
    });
  });

  describe('resetSettings', () => {
    it('restores the defaults', () => {
      useSettingsStore.getState().setTheme('dark');
      useSettingsStore.getState().setSidebarSettings({ recentItemsCount: 3 });
      useSettingsStore.getState().resetSettings();
      expect(useSettingsStore.getState()).toMatchObject({ theme: 'system', sidebar: { recentItemsCount: 5 } });
    });
  });

  it('persists under the drift-settings key', () => {
    useSettingsStore.getState().setTheme('dark');
    const stored = JSON.parse(localStorage.getItem('drift-settings') ?? '{}') as { state?: { theme?: string } };
    expect(stored.state?.theme).toBe('dark');
  });
});
