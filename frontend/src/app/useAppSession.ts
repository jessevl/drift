/**
 * @file useAppSession.ts
 * @description The app's session lifecycle for the root layout: starting, signed out, ready or failed, plus the "session expired" and "workspace access lost" prompts.
 * Based on planneer@a73f6b2:frontend/src/routes/__root.tsx (the state machine, split out of the layout)
 *
 * The phase is derived from three things: whether the start-up finished (`boot`), who is signed in (the auth store),
 * and whether a workspace has been opened for that user. The "session expired" prompt only appears once the app has
 * been shown for the current sign-in; a 401 while starting is handled by bootstrap. A rejected request is retried with a
 * token refresh before the user is asked.
 * Used by: the root layout.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthError, pb } from '@/api';
import { setupAuthListener, useAuthStore } from '@/stores/authStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { bootstrap, openWorkspace, type BootstrapResult } from './bootstrap';
import { useSessionValidator } from './hooks/useSessionValidator';
import { useWorkspaceAccess, type AccessLostReason } from './hooks/useWorkspaceAccess';

export type Phase = 'starting' | 'signed-out' | 'ready' | 'error';

/** The start-up result and the user it was for (a workspace is opened per sign-in). */
type Boot = (BootstrapResult & { userId: string | null }) | null;

/** A session that was checked this recently is not questioned again by a stray 401. */
const RECENTLY_VALIDATED_MS = 10_000;

export interface AppSession {
  phase: Phase;
  errorMessage: string | null;
  sessionExpired: boolean;
  workspaceError: AccessLostReason | null;
  retry: () => void;
  signInAgain: () => void;
  dismissWorkspaceError: () => void;
  openFirstWorkspace: () => void;
}

export function useAppSession(): AppSession {
  const [boot, setBoot] = useState<Boot>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<AccessLostReason | null>(null);

  const user = useAuthStore((s) => s.user);
  const userId = user?.id ?? null;
  const hasBeenReady = useRef(false);
  const recovery = useRef<Promise<boolean> | null>(null);
  const started = useRef(false);
  const opening = useRef<string | null>(null);

  // Signed out (here or in another tab): forget the opened workspace, so the next sign-in opens one again.
  // This is state adjusted while rendering, the pattern React prescribes for reacting to a change in props or state.
  const [previousUserId, setPreviousUserId] = useState(userId);
  if (previousUserId !== userId) {
    setPreviousUserId(userId);
    if (userId === null && !sessionExpired) setBoot({ status: 'signed-out', userId: null });
  }

  const finish = useCallback((result: BootstrapResult) => {
    setBoot({ ...result, userId: useAuthStore.getState().user?.id ?? null });
  }, []);

  // Start once. (StrictMode runs effects twice in development; the guard keeps it to one start.)
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void bootstrap().then(finish);
  }, [finish]);

  useEffect(() => setupAuthListener(), []);

  // The user signed in from the form (or signed in as someone else): open a workspace for them.
  const needsWorkspace = boot !== null && userId !== null && (boot.userId !== userId || boot.status === 'signed-out');
  useEffect(() => {
    if (!needsWorkspace || opening.current === userId) return;
    opening.current = userId;
    void openWorkspace().then((result) => {
      opening.current = null;
      finish(result);
    });
  }, [needsWorkspace, userId, finish]);

  let phase: Phase;
  if (boot === null || needsWorkspace) phase = 'starting';
  else if (userId === null && !sessionExpired) phase = 'signed-out';
  else if (boot.status === 'error') phase = 'error';
  else phase = boot.status === 'ready' ? 'ready' : 'signed-out';

  useEffect(() => {
    if (phase === 'ready') hasBeenReady.current = true;
    else if (phase === 'signed-out') hasBeenReady.current = false;
  }, [phase]);

  const expire = useCallback(() => {
    if (!hasBeenReady.current) return;
    setWorkspaceError(null);
    setSessionExpired(true);
  }, []);

  useSessionValidator({ onSessionExpired: expire });

  useWorkspaceAccess({
    enabled: phase === 'ready' && !!user && !sessionExpired,
    onAccessLost: (reason) => {
      if (!sessionExpired) setWorkspaceError(reason);
    },
  });

  // A 401 from any request: try to refresh the token once before bothering the user.
  useEffect(
    () =>
      onAuthError(() => {
        const { user: current, lastValidatedAt } = useAuthStore.getState();
        if (sessionExpired || !current || Date.now() - lastValidatedAt < RECENTLY_VALIDATED_MS) return;
        recovery.current ??= pb
          .collection('users')
          .authRefresh()
          .then(() => true)
          .catch(() => false)
          .finally(() => {
            recovery.current = null;
          });
        void recovery.current.then((recovered) => {
          if (!recovered && useAuthStore.getState().user) expire();
        });
      }),
    [sessionExpired, expire],
  );

  const retry = useCallback(() => {
    setBoot(null);
    void bootstrap().then(finish);
  }, [finish]);

  const signInAgain = useCallback(() => {
    setSessionExpired(false);
    useAuthStore.getState().logout();
    setBoot({ status: 'signed-out', userId: null });
  }, []);

  const openFirstWorkspace = useCallback(() => {
    setWorkspaceError(null);
    // Reload the list first: it no longer holds the workspace that was lost, and the store opens the first one left.
    void useWorkspaceStore.getState().fetchWorkspaces().catch(() => undefined);
  }, []);

  return {
    phase,
    errorMessage: boot?.status === 'error' ? boot.message : null,
    sessionExpired,
    workspaceError,
    retry,
    signInAgain,
    dismissWorkspaceError: () => setWorkspaceError(null),
    openFirstWorkspace,
  };
}
