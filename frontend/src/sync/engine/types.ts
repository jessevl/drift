/**
 * @file types.ts
 * @description Type definitions for the sync engine: events, state and load results.
 * Ported from planneer@a73f6b2:frontend/src/lib/syncEngine/types.ts
 *
 * Used by: every engine module, the sync store.
 */
import type { Item } from '@/items/types';
import type { TaskRecord } from '@/api/taskRecordsApi';

/** The workspace root, as the API and `watchFolder` name it. */
export const ROOT_FOLDER = 'root';

export interface SyncError {
  operation: string;
  message: string;
  timestamp: number;
  recordId?: string;
}

export interface SyncEngineState {
  isOnline: boolean;
  isSyncing: boolean;
  pendingCount: number;
  errors: SyncError[];
}

export type SyncEventType =
  | 'online'
  | 'offline'
  | 'sync-start'
  | 'sync-complete'
  | 'sync-error'
  | 'op-synced' // one queued operation reached the server; data is { recordId }
  | 'pending-change'
  | 'not-saved-changed' // an item the server refused to create appeared, was retried or was discarded
  | 'data-loaded' // initial load finished
  | 'tasks-changed' // tasks changed, locally or remotely
  | 'items-changed' // items changed, locally or remotely
  | 'doc-changed' // a document changed under the stores; data is { id }
  | 'folder-changed'; // a watched folder's contents changed; data is { folder, changed }

export interface SyncEvent {
  type: SyncEventType;
  data?: unknown;
}

export type SyncEventListener = (event: SyncEvent) => void;

/** Payload of `items-changed` and `tasks-changed`. */
export interface DataChangeEvent<T> {
  action: 'create' | 'update' | 'delete' | 'bulk-load';
  record?: T;
  records?: T[];
  recordId?: string;
}

export interface LoadResult {
  tasks: TaskRecord[];
  items: Item[];
  /** True when the server was not reachable and the device's copy was used. */
  fromCache: boolean;
}

export interface LoadOptions {
  /** Skip the delta sync and fetch the whole sync set again (after sleep, or after a restore). */
  forceFullRefresh?: boolean;
}
