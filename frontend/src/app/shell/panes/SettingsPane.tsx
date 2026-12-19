/**
 * @file SettingsPane.tsx
 * @description The Settings pane: Frameer's settings kit list, as in Harbour: "Search settings", then the pages under their kickers (You, Workspace, Connections and server), each a link to `/settings/<section>` with its plain icon and the open one current. While the search box has text, the matching settings replace the pages; following one clears the search.
 *
 * Used by: the app shell (the docked or floating pane, the phone drawer).
 */
import { SettingsNav } from '@frameer/settings/nav';
import { SETTING_ENTRIES } from '@/features/settings/settingsSearch';
import { SETTINGS_GROUPS, SETTINGS_LABELS, settingsHref } from '@/features/settings/sections';
import { PaneFrame } from './PaneParts';

export function SettingsPane() {
  return (
    <PaneFrame>
      <SettingsNav groups={SETTINGS_GROUPS} entries={SETTING_ENTRIES} labels={SETTINGS_LABELS} href={settingsHref} />
    </PaneFrame>
  );
}
