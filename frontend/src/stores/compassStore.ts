/**
 * @file compassStore.ts
 * @description Which AI features may show (the server's answer from Compass's capabilities and the owner's switches, read at start and every 10 minutes while the tab is in view, and every 15 seconds while Compass is not ready or the list could not be read, so a tab opened before Compass came up notices it promptly) and whether this person hid AI text (`users.preferences.hideAi`, so it follows them to their other devices). A feature that is not listed shows nothing at all: no greyed-out buttons.
 * Used by: the palette, Photos' search, the page editor's AI actions, quick add, Settings › Compass and People.
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import { fetchAiFeatures, type AiFeature } from '@/api/compassApi';
import { fetchUserPref, saveUserPref } from '@/api/userPrefsApi';

const REFRESH_MS = 10 * 60 * 1000;
/** While Compass is not ready (still loading, or the list could not be read) the list is asked again this often. */
export const RETRY_MS = 15 * 1000;

interface CompassState {
  features: readonly AiFeature[];
  /** The person hid AI text and AI actions (search by picture or meaning stays: it writes nothing). */
  hideAi: boolean;
  /** True once the server answered (or could not): until then nothing AI shows. */
  loaded: boolean;
  /** True when the last ask failed or Compass is not ready yet: the list is asked again soon. */
  retry: boolean;
  load: () => Promise<void>;
  setHideAi: (hide: boolean) => void;
}

export const useCompassStore = create<CompassState>()(
  devtools(
    (set) => ({
      features: [],
      hideAi: false,
      loaded: false,
      retry: false,
      load: async () => {
        const [answer, hide] = await Promise.all([fetchAiFeatures().catch(() => null), fetchUserPref('hideAi').catch(() => null)]);
        // A failed ask keeps what was known (a blip must not hide the actions) and is repeated soon.
        set((s) => ({ features: answer ? answer.features : s.features, retry: !answer || answer.pending, hideAi: hide === true, loaded: true }), false, 'load');
      },
      setHideAi: (hide) => {
        set({ hideAi: hide }, false, 'setHideAi');
        void saveUserPref('hideAi', hide).catch(() => undefined);
      },
    }),
    { name: 'compass' },
  ),
);

/** Whether a feature may show to this person: listed by the server, and for machine text or AI actions not hidden. */
export function aiAllowed(state: Pick<CompassState, 'features' | 'hideAi'>, feature: AiFeature): boolean {
  if (!state.features.includes(feature)) return false;
  return feature === 'pictures' || feature === 'meaning' || feature === 'faces' || !state.hideAi;
}

/** The hook form of aiAllowed. */
export function useAiFeature(feature: AiFeature): boolean {
  return useCompassStore((s) => aiAllowed(s, feature));
}

let timer: ReturnType<typeof setInterval> | undefined;

/**
 * Reads the features now, every 10 minutes while the tab is visible, every 15 seconds while Compass is not ready or the
 * list could not be read, and when the tab comes back into view. Returns the stop function.
 */
export function startCompassFeatures(): () => void {
  let last = 0;
  const load = () => {
    last = Date.now();
    void useCompassStore.getState().load();
  };
  load();
  clearInterval(timer);
  timer = setInterval(() => {
    if (document.hidden) return;
    const waited = Date.now() - last;
    if (waited >= REFRESH_MS || (useCompassStore.getState().retry && waited >= RETRY_MS)) load();
  }, RETRY_MS);
  const visible = () => {
    if (!document.hidden && useCompassStore.getState().retry && Date.now() - last >= RETRY_MS) load();
  };
  document.addEventListener('visibilitychange', visible);
  return () => {
    clearInterval(timer);
    document.removeEventListener('visibilitychange', visible);
  };
}
