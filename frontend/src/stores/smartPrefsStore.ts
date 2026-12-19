/**
 * @file smartPrefsStore.ts
 * @description Each person's own choices about smart folders: where one shows (the rail, Today) overriding the document's default, and which built-ins are hidden. They live in `users.preferences.smart` on the server, so they follow the person to other devices; this device keeps a copy (`drift-smart-prefs`) that applies at once and when the server cannot be reached. Keys are item ids or `builtin:` keys.
 * Used by: the rail pins, the Today filter and the smart folder editor.
 */
import { create } from 'zustand';
import { devtools, persist } from 'zustand/middleware';
import { fetchSmartPrefs, saveSmartPrefs, type SmartPrefsJson } from '@/api/userPrefsApi';

export interface SmartPlacementOverride {
  rail?: boolean;
  today?: boolean;
}

interface SmartPrefsState {
  /** Overrides by smart folder id or built-in key. */
  overrides: Record<string, SmartPlacementOverride>;
  /** Built-ins the person hid. */
  hiddenBuiltins: Record<string, true>;
  setOverride: (key: string, patch: SmartPlacementOverride) => void;
  hideBuiltin: (key: string) => void;
  showBuiltin: (key: string) => void;
  /** Reads the server's copy (it wins over this device's) once the person is signed in. */
  load: () => Promise<void>;
}

let pushTimer: ReturnType<typeof setTimeout> | undefined;

/** Saves the choices to the server a moment after the last change; a failure keeps the device copy. */
function pushSoon(get: () => SmartPrefsState): void {
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    const { overrides, hiddenBuiltins } = get();
    void saveSmartPrefs({ overrides: overrides as NonNullable<SmartPrefsJson['overrides']>, hiddenBuiltins }).catch(() => undefined);
  }, 800);
}

export const useSmartPrefsStore = create<SmartPrefsState>()(
  devtools(
    persist(
      (set, get) => ({
        overrides: {},
        hiddenBuiltins: {},
        setOverride: (key, patch) => {
          set((s) => ({ overrides: { ...s.overrides, [key]: { ...s.overrides[key], ...patch } } }), false, 'setOverride');
          pushSoon(get);
        },
        hideBuiltin: (key) => {
          set((s) => ({ hiddenBuiltins: { ...s.hiddenBuiltins, [key]: true } }), false, 'hideBuiltin');
          pushSoon(get);
        },
        showBuiltin: (key) => {
          set(
            (s) => {
              const hiddenBuiltins = { ...s.hiddenBuiltins };
              delete hiddenBuiltins[key];
              return { hiddenBuiltins };
            },
            false,
            'showBuiltin',
          );
          pushSoon(get);
        },
        load: async () => {
          try {
            const saved = await fetchSmartPrefs();
            if (!saved) {
              // Nothing on the server yet: this device's choices become the person's.
              if (Object.keys(get().overrides).length > 0 || Object.keys(get().hiddenBuiltins).length > 0) pushSoon(get);
              return;
            }
            set({ overrides: (saved.overrides ?? {}) as Record<string, SmartPlacementOverride>, hiddenBuiltins: saved.hiddenBuiltins ?? {} }, false, 'load');
          } catch {
            // Offline: the device copy stands.
          }
        },
      }),
      { name: 'drift-smart-prefs', version: 1, partialize: (s) => ({ overrides: s.overrides, hiddenBuiltins: s.hiddenBuiltins }) },
    ),
    { name: 'SmartPrefsStore' },
  ),
);
