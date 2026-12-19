/**
 * @file viewPrefsStore.ts
 * @description The view settings of folders that have no synced item to hold them: the workspace root, and folders this device does not sync (their files load on demand). Kept on this device under `drift-view-prefs`.
 * Based on planneer@a73f6b2:frontend/src/lib/viewPreferences.ts
 *
 * A synced folder keeps its settings in its own item (`viewSettings`), which syncs to other devices; the hook in
 * items/children/useViewSettings.ts picks the source.
 * Used by: ChildrenView through useViewSettings.
 */
import { create } from 'zustand';
import { devtools, persist } from 'zustand/middleware';
import type { ViewSettings } from '@/items/types';

/** The key of the workspace root, which has no item. */
const ROOT_PREFS_KEY = 'root';

interface ViewPrefsState {
  prefs: Record<string, ViewSettings>;
  setPrefs: (containerId: string, settings: ViewSettings) => void;
}

/** The settings kept on this device for a container ('' is the workspace root). */
export const selectPrefs = (containerId: string) => (state: ViewPrefsState): ViewSettings | undefined => state.prefs[containerId || ROOT_PREFS_KEY];

export const useViewPrefsStore = create<ViewPrefsState>()(
  devtools(
    persist(
      (set) => ({
        prefs: {},
        setPrefs: (containerId, settings) => set((s) => ({ prefs: { ...s.prefs, [containerId || ROOT_PREFS_KEY]: settings } }), false, 'setPrefs'),
      }),
      { name: 'drift-view-prefs', version: 1 },
    ),
    { name: 'ViewPrefsStore' },
  ),
);
