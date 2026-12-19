/**
 * @file AccountMenu.tsx
 * @description Drift's account button for the rail's foot and its phone twin: Frameer's `RailAccount` with Drift's pieces. The button face is today's workspace tile with the person's small avatar as a badge; the menu holds the workspaces list and New workspace (WorkspaceSection), the theme, "Your account" (Settings, Account) and, when Yard manages Drift, "Signed in with Yard" and "Yard account ↗"; then Sign out. `AccountSheet` is the same menu in a bottom sheet for the phone's More menu.
 * Used by: AppRail, PhoneTools.
 */
import { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { MobileSheet } from '@frameer/components';
import { RailAccount, RailAccountMenu, type RailAccountProps } from '@frameer/shell/RailAccount';
import { tagHue } from '@/items/tagColor';
import { CreateWorkspaceModal } from '@/features/settings/workspace/CreateWorkspaceModal';
import { WorkspaceSection } from '@/features/settings/workspace/WorkspaceSection';
import { useAuthStore } from '@/stores/authStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { useSuiteInfo } from '@/stores/suiteStore';
import { selectCurrentWorkspace, useWorkspaceStore } from '@/stores/workspaceStore';
import { signOut } from './signOut';

/** What RailAccount needs from Drift's stores, without the app's own section and tile. */
function useAccountProps(): Omit<RailAccountProps, 'tile' | 'section' | 'sheet'> {
  const user = useAuthStore((s) => s.user);
  const theme = useSettingsStore((s) => s.theme);
  const setTheme = useSettingsStore((s) => s.setTheme);
  const suite = useSuiteInfo();
  const navigate = useNavigate();
  return {
    person: { name: user?.name || user?.email || 'Account', email: user?.email, hue: tagHue(user?.id ?? '') },
    theme,
    onTheme: setTheme,
    onYourAccount: () => void navigate({ to: '/settings/$section', params: { section: 'account' } }),
    onSignOut: () => void signOut(),
    managed: suite.managed,
    yardAccountHref: suite.managed ? `${suite.yardUrl}/account` : undefined,
  };
}

/**
 * The rail tile: the open workspace's initial on coral-soft. The soft coral is laid on the paper, not on the canvas the
 * rail stands on: over the canvas the coral-ink letter would be 4.44:1 in light mode, over the paper it is 4.85:1 (7.1:1 dark).
 */
const WORKSPACE_TILE_GROUND = '[background:linear-gradient(var(--coral-soft),var(--coral-soft)),var(--paper)]';

function WorkspaceTile() {
  const name = useWorkspaceStore(selectCurrentWorkspace)?.name ?? '?';
  return (
    <span aria-hidden="true" data-testid="workspace-tile" className={`flex h-[34px] w-[34px] items-center justify-center rounded-full ${WORKSPACE_TILE_GROUND} text-sm font-semibold text-[var(--coral-ink)]`}>
      {name.charAt(0).toUpperCase()}
    </span>
  );
}

export function AccountButton() {
  const props = useAccountProps();
  const [creating, setCreating] = useState(false);
  return (
    <>
      <RailAccount
        {...props}
        tile={<WorkspaceTile />}
        section={(close) => (
          <WorkspaceSection
            close={close}
            onNew={() => {
              close();
              setCreating(true);
            }}
          />
        )}
      />
      <CreateWorkspaceModal isOpen={creating} onClose={() => setCreating(false)} />
    </>
  );
}

/** The phone's account menu: opened from More, drawn as a bottom sheet. */
export function AccountSheet({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const props = useAccountProps();
  const [creating, setCreating] = useState(false);
  return (
    <>
      <MobileSheet isOpen={isOpen} onClose={onClose} title="Account">
        <div className="px-2 pb-3">
          <RailAccountMenu
            {...props}
            close={onClose}
            section={
              <WorkspaceSection
                close={onClose}
                onNew={() => {
                  onClose();
                  setCreating(true);
                }}
              />
            }
          />
        </div>
      </MobileSheet>
      <CreateWorkspaceModal isOpen={creating} onClose={() => setCreating(false)} />
    </>
  );
}
