/**
 * @file dismissedNoticesStore.ts
 * @description The notices a person dismissed, kept in `users.preferences.dismissed` on the server so a dismissal follows them to their other devices: today the older-table banner, by the table's id. Not kept in the browser: nothing shows until the server's copy is read, so a dismissed banner never flashes, and when the server cannot be reached the dismissal lasts for the session.
 * Used by: the table's compatibility banner, the workspace sync (loads it).
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import { fetchUserPref, saveUserPref } from '@/api/userPrefsApi';

interface DismissedJson {
  tableBanners?: Record<string, true>;
}

interface DismissedNoticesState {
  /** Table ids whose compatibility banner was dismissed. */
  tableBanners: Record<string, true>;
  /** True once the server's copy was read (or could not be): until then no notice should show. */
  loaded: boolean;
  dismissTableBanner: (tableId: string) => void;
  load: () => Promise<void>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

let pushTimer: ReturnType<typeof setTimeout> | undefined;

/** Saves a moment after the last dismissal; a failure keeps the session copy. */
function pushSoon(get: () => DismissedNoticesState): void {
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    const json: DismissedJson = { tableBanners: get().tableBanners };
    void saveUserPref('dismissed', json).catch(() => undefined);
  }, 500);
}

export const useDismissedNoticesStore = create<DismissedNoticesState>()(
  devtools(
    (set, get) => ({
      tableBanners: {},
      loaded: false,
      dismissTableBanner: (tableId) => {
        set((s) => ({ tableBanners: { ...s.tableBanners, [tableId]: true } }), false, 'dismissTableBanner');
        pushSoon(get);
      },
      load: async () => {
        try {
          const saved = await fetchUserPref('dismissed');
          const banners = isRecord(saved) && isRecord(saved.tableBanners) ? saved.tableBanners : {};
          // Dismissals made before the read finished are kept next to the server's.
          const merged: Record<string, true> = { ...get().tableBanners };
          for (const id of Object.keys(banners)) merged[id] = true;
          set({ tableBanners: merged, loaded: true }, false, 'load');
        } catch {
          // Offline: nothing is hidden by a copy we cannot read, and a new dismissal lasts for the session.
          set({ loaded: true }, false, 'load');
        }
      },
    }),
    { name: 'DismissedNoticesStore' },
  ),
);
