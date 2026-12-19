/**
 * @file whatsNew.ts
 * @description This build's release notes and their seen state, from Frameer's `createWhatsNew`: the release workflow writes the notes as base64 into `VITE_WHATS_NEW` and the version into `VITE_APP_VERSION`; the seen key is Drift's own (`drift.whatsNew.seen`). A dev build has no notes, so nothing shows.
 * Used by: the Home screen (the card and the desk's parcel).
 */
import { createWhatsNew } from '@frameer/lib/whatsNew';

const env = (name: string): string => {
  const value: unknown = (import.meta.env as Record<string, unknown>)[name];
  return typeof value === 'string' ? value : '';
};

export const whatsNew = createWhatsNew({ seenKey: 'drift.whatsNew.seen', version: env('VITE_APP_VERSION'), notes: env('VITE_WHATS_NEW') });
