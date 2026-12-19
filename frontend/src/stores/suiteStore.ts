/**
 * @file suiteStore.ts
 * @description Whether Yard manages this Drift and who the signed-in person is to it: `info` (managed, Yard's address; public, so the sign-in page has it) and `me` (owner, admin, the household workspace; signed in only). Both are fetched once and kept for the page's life; a failed fetch leaves the standalone defaults, so nothing managed is shown by mistake.
 * Used by: the sign-in page, the callback page, the rail account menu, Settings (Account, Members).
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import { fetchSuiteInfo, fetchSuiteMe, STANDALONE, type SuiteInfo, type SuiteMe } from '@/api/suiteApi';
import { useAuthStore } from './authStore';

const INFO_KEY = 'drift-suite-info';

/** The last answer, so a managed Drift's sign-in page does not flash the password form before the answer arrives. */
function cachedInfo(): SuiteInfo {
  try {
    const raw = localStorage.getItem(INFO_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (typeof parsed === 'object' && parsed !== null && 'managed' in parsed && parsed.managed === true && 'yardUrl' in parsed && typeof parsed.yardUrl === 'string') {
      return { managed: true, yardUrl: parsed.yardUrl, clientId: 'clientId' in parsed && typeof parsed.clientId === 'string' ? parsed.clientId : 'drift', public: 'public' in parsed && parsed.public === true };
    }
  } catch {
    // storage unavailable or not JSON: standalone until the server answers
  }
  return STANDALONE;
}

function rememberInfo(info: SuiteInfo): void {
  try {
    localStorage.setItem(INFO_KEY, JSON.stringify(info));
  } catch {
    // private mode: the next visit asks again
  }
}

const NOBODY: SuiteMe = { owner: false, admin: false, household: '' };

interface SuiteState {
  info: SuiteInfo;
  /** True once the info answer (or its failure) is in. */
  infoLoaded: boolean;
  me: SuiteMe;
  meFor: string;
  loadInfo: () => Promise<void>;
  loadMe: (userId: string) => Promise<void>;
}

let infoRequest: Promise<void> | null = null;

export const useSuiteStore = create<SuiteState>()((set, get) => ({
  info: cachedInfo(),
  infoLoaded: false,
  me: NOBODY,
  meFor: '',
  loadInfo: () => {
    infoRequest ??= fetchSuiteInfo()
      .then((info) => {
        rememberInfo(info);
        set({ info, infoLoaded: true });
      })
      .catch(() => set({ infoLoaded: true }));
    return infoRequest;
  },
  loadMe: async (userId) => {
    if (get().meFor === userId) return;
    set({ meFor: userId });
    try {
      set({ me: await fetchSuiteMe() });
    } catch {
      set({ me: NOBODY, meFor: '' });
    }
  },
}));

/** The managed state, fetched on first use. */
export function useSuiteInfo(): SuiteInfo & { loaded: boolean } {
  const info = useSuiteStore((s) => s.info);
  const loaded = useSuiteStore((s) => s.infoLoaded);
  useEffect(() => {
    void useSuiteStore.getState().loadInfo();
  }, []);
  return { ...info, loaded };
}

/** The signed-in person's role, fetched once per sign-in (only when Yard manages this Drift). */
export function useSuiteMe(): SuiteMe {
  const { managed } = useSuiteInfo();
  const userId = useAuthStore((s) => s.user?.id ?? '');
  const me = useSuiteStore((s) => s.me);
  useEffect(() => {
    if (managed && userId) void useSuiteStore.getState().loadMe(userId);
  }, [managed, userId]);
  return me;
}
