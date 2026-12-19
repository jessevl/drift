/**
 * @file useConnectionStatus.ts
 * @description Hook that watches the browser's connection and the backend's health endpoint, and calls back on reconnect.
 * Ported from planneer@a73f6b2:frontend/src/hooks/useConnectionStatus.ts
 *
 * Used by: the app shell to feed the sync store and show connection state.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { pb } from '@/api';
import { CONNECTION } from '@/lib/config';

export type ConnectionState = 'online' | 'offline' | 'backend-down';

interface ConnectionStatus {
  state: ConnectionState;
  /** True if the browser reports online */
  isOnline: boolean;
  /** True if the backend answered its last health check */
  isBackendAvailable: boolean;
  /** Time of the last successful health check (ms), or null */
  lastBackendCheck: number | null;
  /** Checks the backend now */
  checkBackend: () => Promise<boolean>;
}

interface UseConnectionStatusOptions {
  /** How often to poll the backend (ms) */
  pollInterval?: number;
  /** Called when the connection comes back */
  onReconnect?: () => void;
  /** Whether to poll the backend (default true) */
  enablePolling?: boolean;
}

export function useConnectionStatus(options: UseConnectionStatusOptions = {}): ConnectionStatus {
  const { pollInterval = CONNECTION.HEALTH_CHECK_POLL_INTERVAL_MS, onReconnect, enablePolling = true } = options;

  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [isBackendAvailable, setIsBackendAvailable] = useState(true);
  const [lastBackendCheck, setLastBackendCheck] = useState<number | null>(null);

  const wasOfflineRef = useRef(false);
  const onReconnectRef = useRef(onReconnect);
  useEffect(() => {
    onReconnectRef.current = onReconnect;
  }, [onReconnect]);

  const checkBackend = useCallback(async (): Promise<boolean> => {
    try {
      const response = await fetch(`${pb.baseURL}/api/health`, {
        method: 'GET',
        cache: 'no-store',
        signal: AbortSignal.timeout(CONNECTION.HEALTH_CHECK_TIMEOUT_MS),
      });
      setIsBackendAvailable(response.ok);
      if (response.ok) setLastBackendCheck(Date.now());
      return response.ok;
    } catch {
      setIsBackendAvailable(false);
      return false;
    }
  }, []);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      void checkBackend();
    };
    const handleOffline = () => {
      setIsOnline(false);
      setIsBackendAvailable(false);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [checkBackend]);

  useEffect(() => {
    if (!enablePolling || !isOnline) return;
    const first = setTimeout(() => void checkBackend(), 0);
    const intervalId = setInterval(() => void checkBackend(), pollInterval);
    return () => {
      clearTimeout(first);
      clearInterval(intervalId);
    };
  }, [enablePolling, isOnline, pollInterval, checkBackend]);

  useEffect(() => {
    const offline = !isOnline || !isBackendAvailable;
    if (wasOfflineRef.current && !offline) onReconnectRef.current?.();
    wasOfflineRef.current = offline;
  }, [isOnline, isBackendAvailable]);

  const state: ConnectionState = !isOnline ? 'offline' : !isBackendAvailable ? 'backend-down' : 'online';
  return { state, isOnline, isBackendAvailable, lastBackendCheck, checkBackend };
}
