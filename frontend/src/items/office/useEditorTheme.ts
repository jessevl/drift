/**
 * @file useEditorTheme.ts
 * @description The theme the document editor follows: the app's preference, with "system" resolved through the browser's color-scheme query and followed live.
 *
 * Used by: BuiltinOfficeEditor.
 */
import { useEffect, useState } from 'react';
import { useSettingsStore, type Theme } from '@/stores/settingsStore';

type OfficeTheme = 'light' | 'dark';

/** Light or dark for a preference, given whether the system prefers dark. */
export function resolveEditorTheme(preference: Theme, systemDark: boolean): OfficeTheme {
  if (preference === 'system') return systemDark ? 'dark' : 'light';
  return preference;
}

const QUERY = '(prefers-color-scheme: dark)';

function systemPrefersDark(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(QUERY).matches;
}

export function useEditorTheme(): OfficeTheme {
  const preference = useSettingsStore((s) => s.theme);
  const [systemDark, setSystemDark] = useState(systemPrefersDark);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia(QUERY);
    const onChange = () => setSystemDark(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);
  return resolveEditorTheme(preference, systemDark);
}
