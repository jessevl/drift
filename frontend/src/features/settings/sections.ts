/**
 * @file sections.ts
 * @description The pages of Settings, in three groups a person recognises by what they hold, as Harbour's: **You** (Profile, Appearance, Focus timer, Keyboard), **Workspace** (Members, Storage, Photos, Documents, Import) and **Connections and server** (Sign-in and security, Phones and apps, Compass), with the one line each page opens with, its neutral icon (the icon tells pages apart, never colour), the old addresses that moved and their routes (`/settings/<section>`). Light on purpose: the shell's pane, the phone's list and the breadcrumb read it, while the pages themselves are a lazy chunk. The shape is Frameer's settings kit's (`SettingsGroupDef`).
 * Used by: the Settings pane, the phone's Settings list, the breadcrumb, the settings search, the settings page, the routes.
 */
import type { SettingsGroupDef, SettingsPageDef } from '@frameer/settings/model';

export type SettingsSection = 'account' | 'appearance' | 'focus' | 'shortcuts' | 'members' | 'storage' | 'photos' | 'integrations' | 'import' | 'sign-in' | 'devices' | 'compass';

export const SETTINGS_GROUPS: ReadonlyArray<SettingsGroupDef<SettingsSection>> = [
  {
    title: 'You',
    sections: [
      { id: 'account', label: 'Profile', description: 'Your name, address and time zone.', line: 'user' },
      { id: 'appearance', label: 'Appearance', description: 'Theme, density and the sidebar, on this device.', line: 'palette' },
      { id: 'focus', label: 'Focus timer', description: 'How long a session and its breaks last.', line: 'timer' },
      { id: 'shortcuts', label: 'Keyboard', description: 'Every key Drift answers to. Press ? anywhere.', line: 'keyboard' },
    ],
  },
  {
    title: 'Workspace',
    sections: [
      { id: 'members', label: 'Members', description: 'The people in this workspace and their roles.', line: 'people' },
      { id: 'storage', label: 'Storage', description: 'What takes up space, history and this device.', line: 'database' },
      { id: 'photos', label: 'Photos', description: 'Folders, place names and the map.', line: 'photos' },
      { id: 'integrations', label: 'Documents', description: 'The editor that opens Office files.', line: 'fileedit' },
      { id: 'import', label: 'Import', description: 'Markdown files and folders as pages.', line: 'upload' },
    ],
  },
  {
    title: 'Connections and server',
    sections: [
      { id: 'sign-in', label: 'Sign-in and security', description: 'Password, signing out and your account.', line: 'shield' },
      { id: 'devices', label: 'Phones and apps', description: 'Link a phone, and app passwords for WebDAV.', line: 'smartphone' },
      { id: 'compass', label: 'Compass', description: 'The AI on your server, what it does, and people in photos.', line: 'sparkle' },
    ],
  },
];

/** Old page addresses, kept working: they open the page that now holds them. */
export const SETTINGS_MOVED: Readonly<Record<string, SettingsSection>> = {
  security: 'devices',
};

const ALL: ReadonlyArray<SettingsPageDef<SettingsSection>> = SETTINGS_GROUPS.flatMap((group) => group.sections);

/** The section `/settings` opens at on a wide screen (a phone shows the list instead). */
export const FIRST_SECTION: SettingsSection = 'account';

export const SETTINGS_LABELS = Object.fromEntries(ALL.map((section) => [section.id, section.label])) as Record<SettingsSection, string>;

export function isSettingsSection(value: string): value is SettingsSection {
  return ALL.some((section) => section.id === value);
}

export function settingsSection(id: SettingsSection): SettingsPageDef<SettingsSection> {
  return ALL.find((section) => section.id === id) ?? (ALL[0] as SettingsPageDef<SettingsSection>);
}

export function settingsHref(id: SettingsSection): string {
  return `/settings/${id}`;
}
