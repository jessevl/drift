/**
 * @file SettingsRoute.tsx
 * @description The bodies of the Settings routes. `/settings` opens the first section on a wide screen; on a phone it is the list of pages (Frameer's settings kit: a search box, then the groups as cards of rows with neutral icon tiles, or the matching settings), and each page opens from there with the pill's back button. `/settings/$section` is the page, a lazy chunk; an address that moved leads to its new page and an unknown one says so.
 *
 * Used by: the route files `settings.index.tsx` and `settings.$section.tsx`.
 */
import { lazy, Suspense } from 'react';
import { Navigate } from '@tanstack/react-router';
import { useIsMobile } from '@frameer/shell/useShellMode';
import { PhoneSettingsList } from '@frameer/settings/nav';
import { SETTING_ENTRIES } from '@/features/settings/settingsSearch';
import { FIRST_SECTION, SETTINGS_GROUPS, SETTINGS_LABELS, SETTINGS_MOVED, isSettingsSection, settingsHref } from '@/features/settings/sections';
import { StagePlaceholder } from './StagePlaceholder';

const SettingsPage = lazy(() => import('@/features/settings/SettingsPage').then((m) => ({ default: m.SettingsPage })));

export function SettingsHomeView() {
  const isMobile = useIsMobile();
  if (!isMobile) return <Navigate to="/settings/$section" params={{ section: FIRST_SECTION }} replace />;
  return (
    <nav aria-label="Settings sections" className="px-3 pb-28 pt-2 [--icon-bg:var(--paper)]">
      <PhoneSettingsList groups={SETTINGS_GROUPS} entries={SETTING_ENTRIES} labels={SETTINGS_LABELS} href={settingsHref} />
    </nav>
  );
}

export function SettingsSectionView({ section }: { section: string }) {
  const moved = SETTINGS_MOVED[section];
  if (moved) return <Navigate to="/settings/$section" params={{ section: moved }} replace />;
  if (!isSettingsSection(section)) return <StagePlaceholder title="Not found">There is no settings section called “{section}”.</StagePlaceholder>;
  return (
    <Suspense fallback={null}>
      <SettingsPage section={section} />
    </Suspense>
  );
}
