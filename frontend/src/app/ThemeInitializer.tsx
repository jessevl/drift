/**
 * @file ThemeInitializer.tsx
 * @description Applies the theme preference (light, dark, or follow the system) to the page.
 * Ported from planneer@a73f6b2:frontend/src/app/ThemeInitializer.tsx
 *
 * The work is done by Frameer's ThemeInitializer; this adapter supplies the preference from the settings store.
 * There is one theme with a light and a dark mode.
 * Used by: AppProviders.
 */
import { useEffect } from 'react';
import { ThemeInitializer as FrameerThemeInitializer } from '@frameer/components';
import { useSettingsStore } from '@/stores/settingsStore';

export function ThemeInitializer() {
  const theme = useSettingsStore((s) => s.theme);
  const density = useSettingsStore((s) => s.density);
  // A root attribute lets Frameer's density.css retune every spacing token at once; Comfortable is the unmarked default.
  useEffect(() => {
    document.documentElement.dataset.density = density;
  }, [density]);
  return <FrameerThemeInitializer theme={theme} />;
}
