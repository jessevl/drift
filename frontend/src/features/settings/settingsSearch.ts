/**
 * @file settingsSearch.ts
 * @description The searchable index of Settings: every setting row with the section it lives in and a few keywords, and the pure filter behind the search box. Kept apart from the UI so the matching is unit tested.
 * Used by: the Settings pane and the phone's Settings list (their search box).
 */
import { searchSettings as searchFrom, type SettingEntry as KitEntry } from '@frameer/settings/model';
import type { SettingsSection } from './sections';

export type SettingEntry = KitEntry<SettingsSection>;

export const SETTING_ENTRIES: readonly SettingEntry[] = [
  { section: 'appearance', label: 'Theme', keywords: 'light dark system match colors mode' },
  { section: 'appearance', label: 'Density', keywords: 'comfortable compact spacing rows tight' },
  { section: 'appearance', label: 'Recent items in the sidebar', keywords: 'recent panes count' },
  { section: 'account', label: 'Name', keywords: 'profile rename me' },
  { section: 'account', label: 'E-mail address', keywords: 'profile email verify verified address' },
  { section: 'account', label: 'Time zone', keywords: 'timezone clock memories today' },
  { section: 'sign-in', label: 'Password', keywords: 'change sign in security' },
  { section: 'sign-in', label: 'Sign out', keywords: 'log out session' },
  { section: 'sign-in', label: 'Delete account', keywords: 'remove close danger' },
  { section: 'focus', label: 'Focus timer lengths', keywords: 'pomodoro work break minutes sessions' },
  { section: 'focus', label: 'Start by itself', keywords: 'pomodoro automatic auto start breaks' },
  { section: 'shortcuts', label: 'Keyboard shortcuts', keywords: 'keys hotkeys bindings' },
  { section: 'members', label: 'Members', keywords: 'invite people roles team' },
  { section: 'members', label: 'Delete workspace', keywords: 'remove danger transfer ownership hand over owner' },
  { section: 'storage', label: 'Storage', keywords: 'space quota disk usage statistics' },
  { section: 'storage', label: 'Free up space', keywords: 'empty trash full clear delete cleanup' },
  { section: 'storage', label: 'Version history', keywords: 'versions retention page history keep days' },
  { section: 'storage', label: 'On this device', keywords: 'offline downloads browser sync cache' },
  { section: 'storage', label: 'Download everything', keywords: 'export zip backup' },
  { section: 'photos', label: 'Folders in Photos', keywords: 'photos folders library' },
  { section: 'photos', label: 'People and faces', keywords: 'photos faces people recognition' },
  { section: 'photos', label: 'Place names', keywords: 'photos places geonames cities countries regions language geocoding nominatim photon street' },
  { section: 'photos', label: 'Map background', keywords: 'photos map outline offline tiles openstreetmap background' },
  { section: 'devices', label: 'App passwords', keywords: 'webdav tokens access security' },
  { section: 'devices', label: 'Add a phone', keywords: 'device link qr code scan photos backup android' },
  { section: 'import', label: 'Import Markdown', keywords: 'notes obsidian upload' },
  { section: 'integrations', label: 'Document editor', keywords: 'office documents word excel powerpoint docx xlsx pptx' },
  { section: 'compass', label: 'Compass', keywords: 'ai artificial intelligence companion models search meaning pictures rewrite summarize faces address token' },
  { section: 'compass', label: 'AI use', keywords: 'ai usage statistics requests latency compute' },
  { section: 'compass', label: 'Show AI text', keywords: 'ai hide machine written suggestions' },
];

/** The entries matching every word of `query` in their label, section name or keywords (Frameer's `searchSettings`); an empty query matches nothing. */
export function searchSettings(query: string, sectionLabels: Record<SettingsSection, string>, entries: readonly SettingEntry[] = SETTING_ENTRIES): SettingEntry[] {
  return searchFrom(query, sectionLabels, entries);
}
