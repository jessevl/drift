/**
 * @file AppRail.tsx
 * @description Drift's rail, composed from Frameer's: the mark (it leads home, its boat turns while syncing; the sync state itself is the dot after the title), Search and the inbox (InboxButton) after it, the views, the smart entries, then the foot in the suite's order (Frameer's RailFoot): the app switcher (only when Yard told Drift about other installed apps), the Settings link and the account button last (the workspace tile with the person's badge; its menu holds the workspaces).
 * Why: the rail's layout, the active circle and the pane's hover come from Frameer's Rail; only what is Drift's (the sections, the entries around them) stays here.
 * Used by: the app shell.
 */
import { LineIcon } from '@frameer/icons/LineIcon';
import { Rail, RailLink, type RailSection } from '@frameer/shell/Rail';
import type { PaneHover } from '@frameer/shell/usePane';
import { AppSwitcher } from '@frameer/shell/AppSwitcher';
import { RailFoot } from '@frameer/shell/RailFoot';
import { RAIL_BUTTON } from '@frameer/shell/railStyles';
import { useSuiteApps } from '@frameer/shell/suiteApps';
import { fetchSuiteApps } from '@/api/suiteApi';
import { SmartRailEntries } from '@/features/smart/SmartRailEntries';
import { computeSyncDisplayState, useSyncStore } from '@/stores/syncStore';
import { useUIStore } from '@/stores/uiStore';
import { AccountButton } from './AccountMenu';
import { DriftMark } from '../DriftMark';
import { InboxButton } from './InboxButton';
import { VIEWS, type ViewId } from './views';

const SECTIONS: readonly RailSection[] = VIEWS.map((view) => ({ id: view.id, label: view.label, line: view.line, to: view.to }));
const SETTINGS: RailSection = { id: 'settings', label: 'Settings', line: 'settings', to: '/settings' };

export function AppRail({ activeView, pathname, hover }: { activeView: ViewId; pathname: string; hover: PaneHover }) {
  const setPaletteOpen = useUIStore((s) => s.setPaletteOpen);
  const isOnline = useSyncStore((s) => s.isOnline);
  const errors = useSyncStore((s) => s.errors);
  const isSyncing = useSyncStore((s) => s.isSyncing);
  const pendingCount = useSyncStore((s) => s.pendingCount);
  const suiteApps = useSuiteApps(fetchSuiteApps);
  const syncing = computeSyncDisplayState({ isOnline, errors, isSyncing, pendingCount }) === 'syncing';

  return (
    <Rail
      mark={
        // The D's card fills its whole box, so it is drawn at 33 px inside the 38 px slot the other marks use: the same weight as the tower, disc, ticket and container.
        <span className="flex h-[38px] w-[38px] items-center justify-center">
          <DriftMark size={33} variant="inverted" syncing={syncing} />
        </span>
      }
      markLabel="Drift home"
      markHref="/"
      navLabel="Views"
      sections={SECTIONS}
      activeId={activeView}
      hover={hover}
      leading={
        <>
          <button type="button" onClick={() => setPaletteOpen(true)} aria-label="Search (⌘K)" title="Search (⌘K)" aria-haspopup="dialog" data-motion="search" className={RAIL_BUTTON}>
            <LineIcon name="search" size={22} />
          </button>
          <InboxButton />
        </>
      }
      between={<SmartRailEntries pathname={pathname} />}
      footer={
        // The suite's one order: the app switcher, Settings, then the account last (Frameer's RailAccount).
        <RailFoot
          apps={<AppSwitcher current="drift" apps={suiteApps} />}
          settings={<RailLink section={SETTINGS} active={activeView === 'settings'} />}
          account={<AccountButton />}
        />
      }
    />
  );
}
