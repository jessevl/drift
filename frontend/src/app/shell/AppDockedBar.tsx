/**
 * @file AppDockedBar.tsx
 * @description Drift's docked bar, on Frameer's: the section pane's toggle at the very start (where there is a pane), the breadcrumb at the left (from below the view while the pane docks: the pane's heading beside it names the view) with the sync dot right after it (while the pane docks the dot follows the pane's heading instead), the save indicator and who has the open item open, then the view's tools (on an open item, Full window after them); above an open side panel sits the panel's heading and the hide toggle, which slides with it. Home and Settings have no side panel, so no toggle for it.
 * Why: Frameer's DockedBar owns the bar's chrome (blur, height, the panel's half); the slots are Drift's.
 * Used by: the app shell.
 */
import { useLocation } from '@tanstack/react-router';
import { SaveIndicator } from '@frameer/components/ui/SaveIndicator';
import { BarTools, PaneToggle } from '@frameer/shell/BarTools';
import { LineIcon } from '@frameer/icons/LineIcon';
import { MOD_KEY } from '@frameer/lib/shortcuts';
import { DockedBar } from '@frameer/shell/DockedBar';
import { FocusPill } from '@/features/focus/FocusPill';
import { useSaveStatusStore } from '@/stores/saveStatusStore';
import { AppSyncDot } from '@/sync/AppSyncDot';
import { NotSavedHint } from '@/sync/NotSavedHint';
import { AppCrumbs } from './AppCrumbs';
import { SidePanelContextHeading, SidePanelToggle } from './AppSidePanel';
import { OpenItemPeople } from './OpenItemPeople';
import { useSidePanelShown } from './useSidePanelShown';
import { toggleFullWindow, useFullWindow } from './fullWindow';
import { isSettingsPath, itemIdOfPath } from './views';

/** Full window on an open item: the pane and the side panel go, the rail stays (Ctrl/Cmd+Shift+\ anywhere). */
function FullWindowToggle() {
  const on = useFullWindow();
  const label = on ? 'Leave full window' : 'Full window';
  return (
    <button
      type="button"
      onClick={toggleFullWindow}
      aria-label={label}
      aria-pressed={on}
      title={`${label} (${MOD_KEY} Shift \\)`}
      data-testid="full-window-toggle"
      className={`relative flex h-9 w-9 items-center justify-center rounded-[var(--radius-tree)] text-[var(--ink-2)] hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none ${on ? 'bg-[var(--active)] text-[var(--ink)]' : ''}`}
    >
      <LineIcon name={on ? 'shrink' : 'expand'} size={18} inherit />
    </button>
  );
}

export function AppDockedBar({ showFocus, paneDocked = false, pane }: { showFocus: boolean; paneDocked?: boolean; pane?: { shown: boolean; toggle: () => void } }) {
  const panelShown = useSidePanelShown();
  const phase = useSaveStatusStore((s) => s.phase);
  const problem = useSaveStatusStore((s) => s.problem);
  const { pathname } = useLocation();
  const home = pathname === '/';
  const noPanel = home || isSettingsPath(pathname);
  const itemOpen = itemIdOfPath(pathname) !== null;
  return (
    <DockedBar
      leading={pane ? <PaneToggle shown={pane.shown} onToggle={pane.toggle} shortcut={`${MOD_KEY} \\`} /> : null}
      crumbs={<AppCrumbs belowView={paneDocked} />}
      status={paneDocked ? undefined : <AppSyncDot />}
      middle={
        <>
          <SaveIndicator status={phase} problem={problem} testId="save-indicator" />
          <OpenItemPeople />
        </>
      }
      trailing={<BarTools leading={home ? <NotSavedHint opens="below" /> : null} trailing={
            <>
              {showFocus ? <FocusPill /> : null}
              {itemOpen ? <FullWindowToggle /> : null}
            </>
          } panelToggle={!panelShown && !noPanel ? <SidePanelToggle /> : null} />}
      panel={{ open: panelShown, toggle: <SidePanelToggle />, heading: <SidePanelContextHeading />, slide: true }}
    />
  );
}
