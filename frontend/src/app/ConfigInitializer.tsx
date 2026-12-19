/**
 * @file ConfigInitializer.tsx
 * @description Loads the server's public settings once when the app starts.
 * Ported from planneer@a73f6b2:frontend/src/app/ConfigInitializer.tsx
 *
 * Used by: AppProviders.
 */
import { useEffect } from 'react';
import { useConfigStore } from '@/stores/configStore';

export function ConfigInitializer() {
  const fetchConfig = useConfigStore((s) => s.fetchConfig);

  useEffect(() => {
    void fetchConfig();
  }, [fetchConfig]);

  return null;
}
