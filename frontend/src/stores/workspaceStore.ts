/**
 * @file workspaceStore.ts
 * @description The workspaces the signed-in user belongs to and which one is open. The selection is remembered under `drift-workspace`, so the app reopens where it was, also offline.
 * Ported from planneer@a73f6b2:frontend/src/stores/workspaceStore.ts
 *
 * The server creates a user's personal workspace, a workspace's owner membership and the system folders, so this store
 * never creates a "default" workspace and never writes memberships.
 * Used by: the root layout, WorkspaceSwitcher and every feature that scopes data to a workspace.
 */
import type { RecordModel } from 'pocketbase';
import { create } from 'zustand';
import { devtools, persist } from 'zustand/middleware';
import { getCurrentUserId, pb, safeFilter } from '@/api';
import { isNetworkError } from '@frameer/lib/errors';

export type WorkspaceMemberRole = 'owner' | 'admin' | 'member';

export interface Workspace {
  id: string;
  name: string;
  owner: string;
  isPersonal: boolean;
  /** Bytes of stored files and assets, kept up to date by the server. */
  storageUsed: number;
  /** Live, visible items at the workspace root, kept up to date by the server (the root has no item row to carry the count). */
  rootCount: number;
}

export interface WorkspaceWithRole extends Workspace {
  role: WorkspaceMemberRole;
  /** When the caller joined (the membership's creation time, ISO); how "the workspace I was last invited to" is told. */
  joined?: string;
}

function asRole(value: unknown): WorkspaceMemberRole {
  return value === 'owner' || value === 'admin' ? value : 'member';
}

function toWorkspace(record: RecordModel): Workspace {
  return {
    id: record.id,
    name: String(record.name ?? ''),
    owner: String(record.owner ?? ''),
    isPersonal: record.isPersonal === true,
    storageUsed: Number(record.storageUsed ?? 0),
    rootCount: Number(record.rootCount ?? 0),
  };
}

interface WorkspaceState {
  workspaces: WorkspaceWithRole[];
  currentWorkspaceId: string | null;
  currentWorkspace: WorkspaceWithRole | null;
  isLoading: boolean;
  error: string | null;

  fetchWorkspaces: () => Promise<void>;
  setCurrentWorkspace: (workspaceId: string) => void;
  /** Takes over the used bytes from a storage report, which is newer than the workspace record. */
  setStorageUsed: (workspaceId: string, storageUsed: number) => void;
  createWorkspace: (name: string) => Promise<Workspace>;
  /** Loads the workspaces and makes sure one is open. Offline, the remembered list is used. */
  initializeWorkspace: () => Promise<void>;
  reset: () => void;
}

const initialState = { workspaces: [], currentWorkspaceId: null, currentWorkspace: null, isLoading: false, error: null };

export const WORKSPACE_STORAGE_KEY = 'drift-workspace';
/** The workspace each person last had open on this device, `{ [userId]: workspaceId }`. Only ids; it survives sign-out so the next sign-in of the same person opens where they left. */
export const LAST_WORKSPACE_KEY = 'drift-last-workspace';

function lastWorkspaces(): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(LAST_WORKSPACE_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function rememberWorkspace(userId: string | null | undefined, workspaceId: string) {
  if (!userId) return;
  try {
    localStorage.setItem(LAST_WORKSPACE_KEY, JSON.stringify({ ...lastWorkspaces(), [userId]: workspaceId }));
  } catch {
    // Storage full or blocked: the next sign-in opens the default workspace.
  }
}

/** Which workspace a sign-in opens: the one last used on this device; on a first sign-in the shared workspace the person was most recently invited to; else their default. */
export function workspaceToOpen(workspaces: WorkspaceWithRole[], userId: string | null, preferredId: string): WorkspaceWithRole | undefined {
  const last = userId ? lastWorkspaces()[userId] : undefined;
  const remembered = last ? workspaces.find((w) => w.id === last) : undefined;
  if (remembered) return remembered;
  if (!last) {
    const invited = workspaces
      // `isPersonal` is the owner's side of it: someone else's Personal workspace that they shared with me counts too.
      .filter((w) => w.owner !== userId && w.joined)
      .sort((a, b) => (b.joined ?? '').localeCompare(a.joined ?? ''))[0];
    if (invited) return invited;
  }
  return workspaces.find((w) => w.id === preferredId) ?? workspaces[0];
}

export const useWorkspaceStore = create<WorkspaceState>()(
  devtools(
    persist(
      (set, get) => ({
        ...initialState,

        fetchWorkspaces: async () => {
          set({ isLoading: true, error: null }, false, 'fetchWorkspaces/start');
          try {
            const userId = getCurrentUserId();
            if (!userId) throw new Error('Not signed in');
            // The owner comes first, then admins, then the others (the server's member order).
            const memberships = await pb.collection('workspace_members').getFullList({
              filter: safeFilter('user = {:userId}', { userId }),
              expand: 'workspace',
              sort: 'created',
            });
            const workspaces: WorkspaceWithRole[] = [];
            for (const membership of memberships) {
              const workspace = membership.expand?.workspace;
              if (workspace && !Array.isArray(workspace)) {
                workspaces.push({ ...toWorkspace(workspace), role: asRole(membership.role), joined: typeof membership.created === 'string' ? membership.created : undefined });
              }
            }
            set({ workspaces, isLoading: false }, false, 'fetchWorkspaces/success');

            // Keep the open workspace if it is still there, else open the user's default one (memberships made in the same
            // second sort either way round), else the first.
            const { currentWorkspaceId, setCurrentWorkspace } = get();
            const preferred = String(pb.authStore?.record?.defaultWorkspace ?? '');
            const first = workspaceToOpen(workspaces, userId, preferred);
            if (currentWorkspaceId && workspaces.some((w) => w.id === currentWorkspaceId)) {
              setCurrentWorkspace(currentWorkspaceId);
            } else if (first) {
              setCurrentWorkspace(first.id);
            }
          } catch (error) {
            set({ error: error instanceof Error ? error.message : 'Could not load workspaces', isLoading: false }, false, 'fetchWorkspaces/error');
            throw error;
          }
        },

        setCurrentWorkspace: (workspaceId) => {
          const workspace = get().workspaces.find((w) => w.id === workspaceId) ?? null;
          // The app shell's useWorkspaceSync follows currentWorkspaceId and points the sync engine at it.
          set({ currentWorkspaceId: workspaceId, currentWorkspace: workspace }, false, 'setCurrentWorkspace');
          if (workspace) rememberWorkspace(getCurrentUserId(), workspaceId);
        },

        setStorageUsed: (workspaceId, storageUsed) => {
          const { workspaces, currentWorkspace } = get();
          if (workspaces.find((w) => w.id === workspaceId)?.storageUsed === storageUsed) return;
          set(
            {
              workspaces: workspaces.map((w) => (w.id === workspaceId ? { ...w, storageUsed } : w)),
              currentWorkspace: currentWorkspace?.id === workspaceId ? { ...currentWorkspace, storageUsed } : currentWorkspace,
            },
            false,
            'setStorageUsed',
          );
        },

        createWorkspace: async (name) => {
          set({ error: null }, false, 'createWorkspace/start');
          try {
            // The server makes the caller the owner, adds the membership and creates the system folders.
            const record = await pb.collection('workspaces').create({ name: name.trim() });
            await get().fetchWorkspaces();
            return toWorkspace(record);
          } catch (error) {
            set({ error: error instanceof Error ? error.message : 'Could not create the workspace' }, false, 'createWorkspace/error');
            throw error;
          }
        },

        initializeWorkspace: async () => {
          try {
            await get().fetchWorkspaces();
          } catch (error) {
            // Offline with a remembered workspace list: carry on with it.
            const { workspaces, currentWorkspaceId, setCurrentWorkspace } = get();
            const first = workspaces[0];
            if (isNetworkError(error) && first) {
              setCurrentWorkspace(currentWorkspaceId ?? first.id);
              return;
            }
            throw error;
          }
          if (get().workspaces.length === 0) throw new Error('This account has no workspace');
        },

        reset: () => set(initialState, false, 'reset'),
      }),
      {
        name: WORKSPACE_STORAGE_KEY,
        partialize: (state) => ({ currentWorkspaceId: state.currentWorkspaceId, workspaces: state.workspaces }),
        // The open workspace object is derived from the list; rebuild it when the stored state comes back.
        onRehydrateStorage: () => (state) => {
          if (state?.currentWorkspaceId) state.currentWorkspace = state.workspaces.find((w) => w.id === state.currentWorkspaceId) ?? null;
        },
      },
    ),
    { name: 'WorkspaceStore' },
  ),
);

export const selectCurrentWorkspace = (state: WorkspaceState) => state.currentWorkspace;
export const selectWorkspaces = (state: WorkspaceState) => state.workspaces;
