/**
 * @file bootstrap.ts
 * @description Starting the app: restores the stored session, validates it with the server, and opens the user's workspace.
 * Based on planneer@a73f6b2:frontend/src/routes/__root.tsx (the initialization effects, split out of the root layout)
 *
 * Returns a plain result so the root layout only has to render it. A rejected session is not an error: the user just
 * sees the sign-in screen.
 * Used by: useAppSession.
 */
import { isSessionExpired } from '@frameer/lib/errors';
import { useAuthStore } from '@/stores/authStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';

export type BootstrapResult = { status: 'signed-out' } | { status: 'ready' } | { status: 'error'; message: string };

/** Loads the workspaces of the signed-in user and opens one. */
export async function openWorkspace(): Promise<BootstrapResult> {
  try {
    await useWorkspaceStore.getState().initializeWorkspace();
    return { status: 'ready' };
  } catch (error) {
    if (isSessionExpired(error)) {
      // The stored session was rejected before the app was ever shown. There is nothing to preserve, so this is a
      // plain sign-out rather than the "session expired" prompt.
      useAuthStore.getState().logout();
      return { status: 'signed-out' };
    }
    return { status: 'error', message: error instanceof Error ? error.message : 'The app could not start' };
  }
}

/** Restores the session and, when there is one, opens a workspace. */
export async function bootstrap(): Promise<BootstrapResult> {
  await useAuthStore.getState().initializeAuth();
  if (!useAuthStore.getState().user) return { status: 'signed-out' };
  return openWorkspace();
}
