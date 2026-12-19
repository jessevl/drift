/**
 * @file settingsStore.ts
 * @description App-wide settings kept on this device: the theme, the density and how many recent items the panes show.
 * Ported from planneer@a73f6b2:frontend/src/stores/settingsStore.ts
 *
 * The storage key is `drift-settings`.
 * Used by: ThemeInitializer, Settings (Appearance), the panes.
 */
import { create } from 'zustand';
import { devtools, persist } from 'zustand/middleware';

export type Theme = 'system' | 'light' | 'dark';

/** Comfortable is the default spacing; compact tightens rows, toolbars and the tree (see Frameer's density.css). */
export type Density = 'comfortable' | 'compact';

export interface SidebarSettings {
  /** How many recent items the panes list. */
  recentItemsCount: 3 | 5 | 8 | 12;
}

interface SettingsState {
  theme: Theme;
  density: Density;
  sidebar: SidebarSettings;

  setTheme: (theme: Theme) => void;
  setDensity: (density: Density) => void;
  setSidebarSettings: (settings: Partial<SidebarSettings>) => void;
  resetSettings: () => void;
}

const DEFAULT_SETTINGS = {
  theme: 'system' as Theme,
  density: 'comfortable' as Density,
  sidebar: { recentItemsCount: 5 } as SidebarSettings,
};

export const useSettingsStore = create<SettingsState>()(
  devtools(
    persist(
      (set) => ({
        ...DEFAULT_SETTINGS,
        setTheme: (theme) => set({ theme }, false, 'setTheme'),
        setDensity: (density) => set({ density }, false, 'setDensity'),
        setSidebarSettings: (settings) => set((state) => ({ sidebar: { ...state.sidebar, ...settings } }), false, 'setSidebarSettings'),
        resetSettings: () => set(DEFAULT_SETTINGS, false, 'resetSettings'),
      }),
      {
        name: 'drift-settings',
        version: 2,
        // Version 1 also stored `glyphStyle` (vivid or outline); outline is the only style now, so the key is dropped.
        migrate: (persisted) => {
          const rest = { ...(persisted as Record<string, unknown> | undefined) };
          delete rest.glyphStyle;
          return rest as unknown as SettingsState;
        },
      },
    ),
    { name: 'SettingsStore' },
  ),
);
