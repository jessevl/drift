/**
 * @file AppearanceSettings.tsx
 * @description Settings › Appearance: Frameer's `AppearanceSettings` (the theme as three cards with live previews: light, dark, match the system; the density, Comfortable or Compact, that retunes spacing app-wide), then Drift's own group, the sidebar's Recent items count as a segmented row. All are kept on this device and apply at once.
 * Ported from planneer@a73f6b2:frontend/src/components/settings/sections/GeneralSettings.tsx
 *
 * There is no accent colour to choose: Drift has one look, and coral marks actions.
 * Used by: the settings page.
 */
import { AppearanceSettings as AppearancePage, Group, SegmentedRow } from '@frameer/settings';
import { useSettingsStore, type SidebarSettings } from '@/stores/settingsStore';

type RecentCount = `${SidebarSettings['recentItemsCount']}`;
const RECENT_COUNTS: Array<{ id: RecentCount; label: string }> = [
  { id: '3', label: '3' },
  { id: '5', label: '5' },
  { id: '8', label: '8' },
  { id: '12', label: '12' },
];

export function AppearanceSettings() {
  const theme = useSettingsStore((s) => s.theme);
  const setTheme = useSettingsStore((s) => s.setTheme);
  const density = useSettingsStore((s) => s.density);
  const setDensity = useSettingsStore((s) => s.setDensity);
  const recent = useSettingsStore((s) => s.sidebar.recentItemsCount);
  const setSidebarSettings = useSettingsStore((s) => s.setSidebarSettings);

  return (
    <AppearancePage theme={theme} onTheme={setTheme} density={density} onDensity={setDensity}>
      <Group title="Sidebar" foot="Saved on this device.">
        <SegmentedRow<RecentCount>
          line="recent"
          label="Recent items"
          hint="How many the panes list"
          options={RECENT_COUNTS}
          value={`${recent}`}
          onChange={(value) => setSidebarSettings({ recentItemsCount: Number(value) as SidebarSettings['recentItemsCount'] })}
        />
      </Group>
    </AppearancePage>
  );
}
