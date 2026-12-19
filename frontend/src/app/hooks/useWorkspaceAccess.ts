/**
 * @file useWorkspaceAccess.ts
 * @description Notices when the signed-in user loses the open workspace (removed from it, or it was deleted): by a periodic membership check and by realtime events.
 * Copied from planneer@a73f6b2:frontend/src/hooks/useWorkspaceAccess.ts (typed; the unused `useHasWorkspaceAccess` is dropped)
 *
 * An expired token makes PocketBase answer with empty lists instead of 401, which would look like "removed from the
 * workspace"; the checks therefore skip themselves while the session is not valid and leave that case to the session validator.
 * Used by: the root layout.
 */
import { useCallback, useEffect, useRef } from 'react';
import { ClientResponseError } from 'pocketbase';
import { isAuthenticated, pb, safeFilter } from '@/api';
import { VALIDATION } from '@/lib/config';
import { useAuthStore } from '@/stores/authStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { isSessionExpired, logError } from '@frameer/lib/errors';

/** How often to check membership (15 minutes). */
const DEFAULT_INTERVAL_MS = 15 * 60 * 1000;

export type AccessLostReason = 'removed' | 'deleted';

interface Options {
  onAccessLost?: (reason: AccessLostReason) => void;
  validationInterval?: number;
  enabled?: boolean;
}

export function useWorkspaceAccess({ onAccessLost, validationInterval = DEFAULT_INTERVAL_MS, enabled = true }: Options = {}): void {
  const workspaceId = useWorkspaceStore((s) => s.currentWorkspaceId);
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const lastCheck = useRef(0);
  const lostRef = useRef(onAccessLost);

  useEffect(() => {
    lostRef.current = onAccessLost;
  }, [onAccessLost]);

  const validate = useCallback(async () => {
    if (!workspaceId || !userId || !isAuthenticated()) return;
    if (Date.now() - lastCheck.current < validationInterval / 2) return;
    try {
      const found = await pb.collection('workspace_members').getList(1, 1, {
        filter: safeFilter('workspace = {:workspaceId} && user = {:userId}', { workspaceId, userId }),
      });
      lastCheck.current = Date.now();
      // The token may have expired during the request, which also gives an empty list.
      if (found.totalItems === 0 && isAuthenticated()) lostRef.current?.('removed');
    } catch (error) {
      if (isSessionExpired(error)) return;
      if (error instanceof ClientResponseError && error.status === 404) {
        lostRef.current?.('deleted');
        return;
      }
      logError(error, 'useWorkspaceAccess', { action: 'validate' });
    }
  }, [workspaceId, userId, validationInterval]);

  useEffect(() => {
    if (!enabled || !workspaceId || !userId) return;
    const timeout = setTimeout(() => void validate(), VALIDATION.WORKSPACE_VALIDATION_DELAY_MS);
    const interval = setInterval(() => void validate(), validationInterval);
    return () => {
      clearTimeout(timeout);
      clearInterval(interval);
    };
  }, [enabled, workspaceId, userId, validate, validationInterval]);

  // Realtime: the membership row or the workspace itself disappearing.
  useEffect(() => {
    if (!enabled || !workspaceId || !userId) return;
    const members = pb.collection('workspace_members');
    members
      .subscribe('*', (event) => {
        if (event.action === 'delete' && event.record.workspace === workspaceId && event.record.user === userId) lostRef.current?.('removed');
      })
      .catch((error: unknown) => logError(error, 'useWorkspaceAccess', { action: 'subscribe/members' }));

    const workspaces = pb.collection('workspaces');
    workspaces
      .subscribe(workspaceId, (event) => {
        if (event.action === 'delete') lostRef.current?.('deleted');
      })
      .catch((error: unknown) => logError(error, 'useWorkspaceAccess', { action: 'subscribe/workspace' }));

    return () => {
      // Unsubscribing while signed out is refused by the server ("authorization don't match"); the connection is gone anyway.
      if (pb.authStore.isValid) {
        void members.unsubscribe('*').catch(() => undefined);
        void workspaces.unsubscribe(workspaceId).catch(() => undefined);
      }
    };
  }, [enabled, workspaceId, userId]);
}
