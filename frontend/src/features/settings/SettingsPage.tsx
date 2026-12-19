/**
 * @file SettingsPage.tsx
 * @description One page of Settings on the stage (`/settings/<section>`), as Harbour's: Frameer's `SettingsPageFrame`, a centred column that opens with the page's neutral icon tile left of a 22 px title and its one line (below 768 px the phone's title is the only title), then the page, built from Frameer's settings kit. The pages are listed in the Settings pane; the docked bar's breadcrumb reads Settings › the page.
 * Ported from planneer@a73f6b2:frontend/src/components/layout/SettingsModal.tsx
 *
 * Import is Markdown; a whole old workspace comes in on the server (docs/guides).
 * Used by: the `/settings/$section` route, as a lazy chunk.
 */
import type { ReactNode } from 'react';
import { Note, SettingsPageFrame } from '@frameer/settings';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { ProfileSettings } from './ProfileSettings';
import { AppearanceSettings } from './AppearanceSettings';
import { CompassSettings } from './compass/CompassSettings';
import { FocusSettings } from './FocusSettings';
import { MarkdownImportSettings } from './import/MarkdownImportSettings';
import { OfficeSettings } from './integrations/OfficeSettings';
import { MembersSettings } from './MembersSettings';
import { PhotosSettings } from './photos/PhotosSettings';
import { AppPasswordsSettings } from './security/AppPasswordsSettings';
import { SignInSettings } from './security/SignInSettings';
import { settingsSection, type SettingsSection } from './sections';
import { KeyboardSettings } from './shortcuts';
import { StorageSettings } from './storage/StorageSettings';

function Section({ id }: { id: SettingsSection }) {
  const workspaceId = useWorkspaceStore((s) => s.currentWorkspaceId);
  const needsWorkspace = (body: (workspace: string) => ReactNode) => (workspaceId ? body(workspaceId) : <Note>Open a workspace first.</Note>);
  switch (id) {
    case 'account':
      return <ProfileSettings />;
    case 'appearance':
      return <AppearanceSettings />;
    case 'focus':
      return <FocusSettings />;
    case 'shortcuts':
      return <KeyboardSettings />;
    case 'members':
      return <MembersSettings />;
    case 'storage':
      return needsWorkspace((workspace) => <StorageSettings workspaceId={workspace} />);
    case 'photos':
      return <PhotosSettings />;
    case 'integrations':
      return <OfficeSettings />;
    case 'import':
      return needsWorkspace(() => <MarkdownImportSettings />);
    case 'sign-in':
      return <SignInSettings />;
    case 'devices':
      return needsWorkspace((workspace) => <AppPasswordsSettings workspaceId={workspace} />);
    case 'compass':
      return <CompassSettings />;
  }
}

export function SettingsPage({ section }: { section: SettingsSection }) {
  const { label, description, line } = settingsSection(section);
  return (
    <SettingsPageFrame title={label} description={description} line={line} titleId="stage-title">
      {/* Remounting per section starts each one with fresh state. */}
      <Section key={section} id={section} />
    </SettingsPageFrame>
  );
}
