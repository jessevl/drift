/**
 * @file syncStore.ts
 * @description Sync state for the UI: online or offline, whether a sync is running, how many changes wait, and the last errors.
 * Ported from planneer@a73f6b2:frontend/src/stores/syncStore.ts
 *
 * The engine only reports its state; each data store subscribes to the engine's `items-changed` and `tasks-changed`
 * events itself, and the app shell starts the load.
 * Used by: SyncHint, the stage hint pills, the app shell.
 */
import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import { syncEngine, type NotSavedItem, type SyncEvent } from '@/sync/engine';
import { getPendingCount } from '@/sync/offlineDb';
import { getPendingUploadCount } from '@/sync/uploadQueue';
import { useWorkspaceStore } from './workspaceStore';

export interface SyncError {
  id: string;
  message: string;
  operation?: string;
  recordId?: string;
  /** A failure the queue retries by itself (network, rate limit, a server hiccup): the next operation that goes through clears it. */
  transient?: boolean;
  timestamp: number;
}

interface SyncState {
  isOnline: boolean;
  isBackendAvailable: boolean;
  /** The queue is replaying, or a load is bringing in the server's changes (the device's copy shows meanwhile). */
  isSyncing: boolean;
  /** Queued operations plus assets waiting to upload. */
  pendingCount: number;
  lastSyncAt: number | null;
  /** The most recent errors, newest first. */
  errors: SyncError[];
  /** Items the server refused to create; the device keeps them until the user retries or discards them. */
  notSaved: NotSavedItem[];
  isInitialized: boolean;

  /** Starts the engine and follows its events. Safe to call twice. */
  initialize: () => Promise<void>;
  shutdown: () => void;
  setBackendAvailable: (available: boolean) => void;
  updatePendingCount: () => Promise<void>;
  refreshNotSaved: () => Promise<void>;
  addError: (error: Omit<SyncError, 'id' | 'timestamp'>) => void;
  clearErrors: () => void;
  dismissError: (id: string) => void;
  /** Replays the queue now (no-op offline or while a sync runs). */
  triggerSync: () => Promise<void>;
}

const MAX_ERRORS = 10;

async function countPending(): Promise<number> {
  const workspaceId = useWorkspaceStore.getState().currentWorkspaceId ?? undefined;
  const [operations, uploads] = await Promise.all([getPendingCount(workspaceId), getPendingUploadCount(workspaceId)]);
  return operations + uploads;
}

let unsubscribeEngine: (() => void) | null = null;
let unsubscribeServerLoads: (() => void) | null = null;
/** The two things the store's `isSyncing` stands for: the queue replaying, and loads bringing in the server's changes. */
const activity = { queue: false, serverLoads: 0 };
const syncingNow = () => activity.queue || activity.serverLoads > 0;

export const useSyncStore = create<SyncState>()(
  devtools(
    (set, get) => ({
      isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
      isBackendAvailable: true,
      isSyncing: false,
      pendingCount: 0,
      lastSyncAt: null,
      errors: [],
      notSaved: [],
      isInitialized: false,

      initialize: async () => {
        if (get().isInitialized) return;
        await syncEngine.init();

        unsubscribeEngine = syncEngine.subscribe((event: SyncEvent) => {
          switch (event.type) {
            case 'online':
              set({ isOnline: true }, false, 'sync/online');
              break;
            case 'offline':
              set({ isOnline: false }, false, 'sync/offline');
              break;
            case 'sync-start':
              activity.queue = true;
              set({ isSyncing: true }, false, 'sync/start');
              break;
            case 'sync-complete': {
              const data = event.data as { pendingCount: number } | undefined;
              // -1 means "a realtime message arrived": the pending count did not change.
              activity.queue = false;
              set(
                { isSyncing: syncingNow(), lastSyncAt: Date.now(), ...(data && data.pendingCount >= 0 ? { pendingCount: data.pendingCount } : {}) },
                false,
                'sync/complete',
              );
              if (data && data.pendingCount >= 0) void get().updatePendingCount();
              break;
            }
            case 'sync-error': {
              const error = event.data as { message: string; operation?: string; recordId?: string; transient?: boolean } | undefined;
              if (error) get().addError(error);
              activity.queue = false;
              set({ isSyncing: syncingNow() }, false, 'sync/error');
              break;
            }
            case 'op-synced': {
              // The retry went through: an error the queue was retrying, or one about the record that just synced, is over. A refusal of another record stays until dismissed.
              const recordId = (event.data as { recordId?: string } | undefined)?.recordId;
              const errors = get().errors.filter((e) => !e.transient && !(recordId && e.recordId === recordId));
              if (errors.length !== get().errors.length) set({ errors }, false, 'sync/opSynced');
              break;
            }
            case 'pending-change':
              void get().updatePendingCount();
              break;
            case 'not-saved-changed':
            case 'data-loaded':
              void get().refreshNotSaved();
              break;
            default:
              break;
          }
        });

        unsubscribeServerLoads = syncEngine.onServerLoads((running) => {
          activity.serverLoads = running;
          set({ isSyncing: syncingNow() }, false, 'sync/serverLoads');
        });
        set({ isInitialized: true, pendingCount: await countPending() }, false, 'sync/initialized');
        void get().refreshNotSaved();
      },

      shutdown: () => {
        unsubscribeEngine?.();
        unsubscribeEngine = null;
        unsubscribeServerLoads?.();
        unsubscribeServerLoads = null;
        activity.queue = false;
        activity.serverLoads = 0;
        syncEngine.stopRealtime();
        syncEngine.destroy();
        set({ isInitialized: false }, false, 'sync/shutdown');
      },

      setBackendAvailable: (available) => set({ isBackendAvailable: available }, false, 'sync/setBackendAvailable'),

      updatePendingCount: async () => set({ pendingCount: await countPending() }, false, 'sync/updatePendingCount'),

      refreshNotSaved: async () => {
        const workspaceId = useWorkspaceStore.getState().currentWorkspaceId;
        const notSaved = workspaceId ? await syncEngine.listNotSaved(workspaceId) : [];
        // Most refreshes find the list unchanged; keep the reference so subscribers do not render for nothing.
        const same = notSaved.length === get().notSaved.length && notSaved.every((n, i) => get().notSaved[i]?.id === n.id && get().notSaved[i]?.reason === n.reason);
        if (!same) set({ notSaved }, false, 'sync/refreshNotSaved');
      },

      addError: (error) => {
        const entry: SyncError = { ...error, id: `err_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, timestamp: Date.now() };
        set({ errors: [entry, ...get().errors].slice(0, MAX_ERRORS) }, false, 'sync/addError');
      },

      clearErrors: () => set({ errors: [] }, false, 'sync/clearErrors'),

      dismissError: (id) => set({ errors: get().errors.filter((e) => e.id !== id) }, false, 'sync/dismissError'),

      triggerSync: async () => {
        const { isOnline, isSyncing } = get();
        if (!isOnline || isSyncing) return;
        try {
          await syncEngine.forceSync(useWorkspaceStore.getState().currentWorkspaceId ?? undefined);
        } catch (error) {
          get().addError({ message: String(error), operation: 'sync' });
        }
      },
    }),
    { name: 'SyncStore' },
  ),
);

/** What the hint pill shows. */
export type SyncDisplayState = 'synced' | 'syncing' | 'pending' | 'offline' | 'error';

export function computeSyncDisplayState(state: Pick<SyncState, 'isOnline' | 'errors' | 'isSyncing' | 'pendingCount'>): SyncDisplayState {
  if (!state.isOnline) return 'offline';
  if (state.errors.length > 0) return 'error';
  if (state.isSyncing) return 'syncing';
  if (state.pendingCount > 0) return 'pending';
  return 'synced';
}
