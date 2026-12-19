/**
 * @file useSessionValidator.ts
 * @description Keeps the signed-in session alive and reports when it ended: refreshes the token before it expires, checks it now and then, and re-checks when the app wakes from the background.
 * Copied from planneer@a73f6b2:frontend/src/hooks/useSessionValidator.ts (typed; token parsing made strict)
 *
 * Offline is not an expired session: network errors never invalidate it.
 * Used by: the root layout.
 */
import { useCallback, useEffect, useRef } from 'react';
import { getCurrentUserId, isAuthenticated, pb } from '@/api';
import { VALIDATION } from '@/lib/config';
import { useAuthStore } from '@/stores/authStore';
import { isNetworkError, isSessionExpired, logError } from '@frameer/lib/errors';

/** The expiry time in ms of a PocketBase JWT, or 0 if it cannot be read. */
function tokenExpiryMs(token: string): number {
  const parts = token.split('.');
  const payload = parts[1];
  if (parts.length !== 3 || !payload) return 0;
  try {
    const claims: unknown = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
    return typeof claims === 'object' && claims !== null && 'exp' in claims && typeof claims.exp === 'number' ? claims.exp * 1000 : 0;
  } catch {
    return 0;
  }
}

/** Refresh the token when it will expire within this long (2 days). */
const PROACTIVE_REFRESH_MS = 2 * 24 * 60 * 60 * 1000;

interface Options {
  /** How often to check the session (ms). Default one minute. */
  validationInterval?: number;
  /** Called when the session ended and could not be recovered. */
  onSessionExpired?: () => void;
}

export function useSessionValidator({ validationInterval = 60_000, onSessionExpired }: Options = {}): void {
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const lastValidatedAt = useAuthStore((s) => s.lastValidatedAt);
  const lastCheck = useRef(0);
  const expiredRef = useRef(onSessionExpired);

  useEffect(() => {
    expiredRef.current = onSessionExpired;
  }, [onSessionExpired]);
  useEffect(() => {
    lastCheck.current = lastValidatedAt;
  }, [userId, lastValidatedAt]);

  const markValidated = useCallback(() => {
    lastCheck.current = Date.now();
    useAuthStore.setState({ lastValidatedAt: lastCheck.current });
  }, []);

  /** Asks the server for a fresh token. */
  const refresh = useCallback(async (): Promise<boolean> => {
    if (!pb.authStore.token) return false;
    try {
      await pb.collection('users').authRefresh();
      markValidated();
      return true;
    } catch (error) {
      return isNetworkError(error) && !isSessionExpired(error); // offline: carry on
    }
  }, [markValidated]);

  /** True while the session looks valid. */
  const validate = useCallback(async (): Promise<boolean> => {
    const token = pb.authStore.token;
    const expiry = tokenExpiryMs(token);
    if (!token || expiry === 0 || Date.now() >= expiry) return false;
    if (Date.now() - lastCheck.current < validationInterval / 2) return true; // checked a moment ago

    const id = getCurrentUserId();
    if (!id) return false;
    try {
      await pb.collection('users').getOne(id);
      markValidated();
      return true;
    } catch (error) {
      if (isSessionExpired(error)) {
        logError(error, 'SessionValidator', { action: 'validate' });
        return false;
      }
      return true; // network and other errors do not end a session
    }
  }, [markValidated, validationInterval]);

  const fullValidation = useCallback(async () => {
    try {
      const expiry = tokenExpiryMs(pb.authStore.token);
      if (expiry !== 0 && expiry - Date.now() < PROACTIVE_REFRESH_MS && (await refresh())) return;
      if (await validate()) return;
      // A recently expired token may still be refreshed by the server.
      if (pb.authStore.token && (await refresh())) return;
      expiredRef.current?.();
    } catch (error) {
      logError(error, 'SessionValidator', { action: 'fullValidation' });
    }
  }, [refresh, validate]);

  useEffect(() => {
    if (!userId || !isAuthenticated()) return;
    const timeout = setTimeout(() => void fullValidation(), VALIDATION.SESSION_VALIDATION_DELAY_MS);
    const interval = setInterval(() => void fullValidation(), validationInterval);
    return () => {
      clearTimeout(timeout);
      clearInterval(interval);
    };
  }, [fullValidation, validationInterval, userId]);

  useEffect(() => {
    const recheck = () => {
      if (Date.now() - lastCheck.current > validationInterval / 2) void fullValidation();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') recheck();
    };
    window.addEventListener('focus', recheck);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('focus', recheck);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [fullValidation, validationInterval]);
}
