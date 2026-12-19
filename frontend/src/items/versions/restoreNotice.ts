/**
 * @file restoreNotice.ts
 * @description Reads the restore marker the server leaves in a page's `meta` when someone restores a version, and words the banner other open editors see.
 * Used by: RestoreBanner.
 */
import { describeRestoredVersion } from '@/items/versionWords';

export interface RestoreNotice {
  /** When the restore happened (server time). */
  at: string;
  by: string;
  byName: string;
  /** The label of the version, or its time. */
  version: string;
}

/** The marker in `item.meta.restored`, or null when the page was never restored (or the field has another shape). */
export function restoreNoticeOf(meta: unknown): RestoreNotice | null {
  if (meta === null || typeof meta !== 'object') return null;
  const restored = (meta as { restored?: unknown }).restored;
  if (restored === null || typeof restored !== 'object') return null;
  const { at, by, byName, version } = restored as Record<string, unknown>;
  if (typeof at !== 'string' || typeof by !== 'string') return null;
  return { at, by, byName: typeof byName === 'string' ? byName : '', version: typeof version === 'string' ? version : '' };
}

/** "Restored to the version from 12 Oct, 14:02 by Mila." */
export function restoreBannerText(notice: RestoreNotice): string {
  return `Restored to ${describeRestoredVersion(notice.version)} by ${notice.byName || 'someone'}.`;
}
