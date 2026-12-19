/**
 * @file photoEditStore.ts
 * @description What the photo editor keeps between photos: the copied edit ("Copy edits", pasted with ⌘V in the editor or onto a Photos selection), and the person's own presets (named recipes without the framing, spots and masks). Presets live in `users.preferences.photoPresets` on the server, so they follow the person to their other devices; they are read when the Looks tool first shows, and presets kept in this browser by an older version are moved there once.
 * Used by: the photo editor (Looks tool, copy and paste), the Photos selection's "Paste edits".
 */
import { create } from 'zustand';
import { fetchUserPref, saveUserPref } from '@/api/userPrefsApi';
import { defaultRecipe, readRecipe, type Recipe } from '@/items/edit/photo/engine/recipe';

export interface PhotoPreset {
  id: string;
  name: string;
  recipe: Recipe;
}

/** At most this many presets: they share the user's 100 KB of preferences with everything else kept there. */
export const MAX_PRESETS = 30;
/** The browser key older versions kept presets under. */
const LEGACY_KEY = 'drift-photo-edit';

interface PhotoEditState {
  /** The copied edit, or null. Not kept across reloads. */
  copied: Recipe | null;
  presets: PhotoPreset[];
  /** True once the server's presets were read (or could not be). */
  loaded: boolean;
  copy: (recipe: Recipe) => void;
  /** Adds a preset; false when the list is full. */
  addPreset: (name: string, recipe: Recipe) => boolean;
  removePreset: (id: string) => void;
  load: () => Promise<void>;
}

/** A preset never carries a crop, spots or masks: they belong to one photo. */
function presetRecipe(r: Recipe): Recipe {
  return { ...readRecipe(r), geometry: defaultRecipe().geometry, heal: [], masks: [] };
}

/** Presets read like any recipe, so an old or hand-edited entry cannot break the editor. */
function readPresets(saved: unknown): PhotoPreset[] {
  if (!Array.isArray(saved)) return [];
  return saved.flatMap((p: unknown) => {
    const o = (typeof p === 'object' && p !== null ? p : {}) as { id?: unknown; name?: unknown; recipe?: unknown };
    return typeof o.id === 'string' && typeof o.name === 'string' ? [{ id: o.id, name: o.name, recipe: presetRecipe(readRecipe(o.recipe)) }] : [];
  });
}

function legacyPresets(): PhotoPreset[] {
  try {
    const raw = localStorage.getItem(LEGACY_KEY);
    return raw ? readPresets((JSON.parse(raw) as { state?: { presets?: unknown } }).state?.presets) : [];
  } catch {
    return [];
  }
}

let pushTimer: ReturnType<typeof setTimeout> | undefined;
let loading: Promise<void> | null = null;

/** Saves a moment after the last change; when the server cannot be reached the list lasts for the session. */
function pushSoon(get: () => PhotoEditState): void {
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => void saveUserPref('photoPresets', get().presets).catch(() => undefined), 400);
}

export const usePhotoEditStore = create<PhotoEditState>()((set, get) => ({
  copied: null,
  presets: [],
  loaded: false,
  copy: (recipe) => set({ copied: readRecipe(recipe) }),
  addPreset: (name, recipe) => {
    if (get().presets.length >= MAX_PRESETS) return false;
    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    set((s) => ({ presets: [...s.presets, { id, name: name.trim().slice(0, 60) || 'Preset', recipe: presetRecipe(recipe) }] }));
    pushSoon(get);
    return true;
  },
  removePreset: (id) => {
    set((s) => ({ presets: s.presets.filter((p) => p.id !== id) }));
    pushSoon(get);
  },
  load: () => {
    loading ??= (async () => {
      try {
        const server = readPresets(await fetchUserPref('photoPresets'));
        const legacy = legacyPresets().filter((p) => !server.some((s) => s.id === p.id));
        // Presets added before the read finished stay next to the server's.
        const added = get().presets.filter((p) => !server.some((s) => s.id === p.id) && !legacy.some((l) => l.id === p.id));
        set({ presets: [...server, ...legacy, ...added].slice(0, MAX_PRESETS), loaded: true });
        if (legacy.length > 0 || added.length > 0) {
          await saveUserPref('photoPresets', get().presets);
          localStorage.removeItem(LEGACY_KEY);
        }
      } catch {
        set({ loaded: true });
        loading = null;
      }
    })();
    return loading;
  },
}));
