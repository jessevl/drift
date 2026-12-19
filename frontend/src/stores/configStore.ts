/**
 * @file configStore.ts
 * @description The server's public settings (/api/config): version, whether registration is open, optional features. Cached under `drift-config` so the sign-in screen works offline.
 * Ported from planneer@a73f6b2:frontend/src/stores/configStore.ts
 *
 * The optional features (Unsplash covers among them) are entries in `features`.
 * Used by: ConfigInitializer and the sign-in form.
 */
import { create } from 'zustand';
import { devtools, persist } from 'zustand/middleware';
import { pb } from '@/api';
import { isNetworkError } from '@frameer/lib/errors';

export interface AppConfig {
  version: string;
  /** How the server names itself on the sign-in screen (DRIFT_SERVER_NAME or its host); empty until the first fetch. */
  serverName?: string;
  registrationOpen: boolean;
  /** How to reach whoever runs the server (DRIFT_CONTACT); empty when not set. Shown under "Ask for an invite". */
  contact?: string;
  features: string[];
}

interface ConfigState {
  config: AppConfig;
  /** True until the first fetch has finished (the cached config is shown meanwhile). */
  isLoading: boolean;
  error: string | null;
  fetchConfig: () => Promise<void>;
}

/** Until the server has answered, registration is treated as closed: the form must not be offered by mistake. */
const initialConfig: AppConfig = { version: '', serverName: '', contact: '', registrationOpen: false, features: [] };

function parseConfig(data: unknown): AppConfig {
  if (typeof data !== 'object' || data === null) throw new Error('Unexpected response from /api/config');
  const features = 'features' in data && Array.isArray(data.features) ? data.features.filter((f): f is string => typeof f === 'string') : [];
  return {
    version: 'version' in data && typeof data.version === 'string' ? data.version : '',
    serverName: 'serverName' in data && typeof data.serverName === 'string' ? data.serverName : '',
    registrationOpen: 'registrationOpen' in data && data.registrationOpen === true,
    contact: 'contact' in data && typeof data.contact === 'string' ? data.contact : '',
    features,
  };
}

export const CONFIG_STORAGE_KEY = 'drift-config';

export const useConfigStore = create<ConfigState>()(
  devtools(
    persist(
      (set) => ({
        config: initialConfig,
        isLoading: true,
        error: null,

        fetchConfig: async () => {
          try {
            const response = await fetch(`${pb.baseURL}/api/config`);
            if (!response.ok) throw new Error(`Could not load the server settings (${response.status})`);
            set({ config: parseConfig(await response.json()), isLoading: false, error: null }, false, 'fetchConfig/success');
          } catch (error) {
            if (isNetworkError(error)) {
              set({ isLoading: false }, false, 'fetchConfig/offline'); // keep the cached config
              return;
            }
            set({ error: error instanceof Error ? error.message : 'Unknown error', isLoading: false }, false, 'fetchConfig/error');
          }
        },
      }),
      { name: CONFIG_STORAGE_KEY, partialize: (state) => ({ config: state.config }) },
    ),
    { name: 'ConfigStore' },
  ),
);
