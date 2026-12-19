/**
 * @file index.ts
 * @description The sync engine: offline-first reads and writes of items and tasks, with last-writer-wins merging.
 * Ported from planneer@a73f6b2:frontend/src/lib/syncEngine/index.ts
 *
 * - Local write: saved to IndexedDB at once, queued, pushed when online.
 * - Remote change (realtime): merged into IndexedDB, then announced to the stores.
 * - Reconnect: the queue replays in order, then the server's changes are merged.
 * - Realtime start: a load fetches after the subscriptions are confirmed, or the confirmation brings a delta load.
 *
 * Listings page through `itemsApi`; assets go through `../uploadQueue`.
 * Used by: the sync store and the adapter.
 */
import type { Item } from '@/items/types';
import type { TaskRecord } from '@/api/taskRecordsApi';
import { generateId } from '@/api/client';
import { fetchItem } from '@/api/itemsApi';
import { CONNECTION, devLog } from '@/lib/config';
import {
  clearWorkspaceData,
  deleteLocalItem,
  getLocalItem,
  getPendingCount,
  type OfflineItem,
  type OfflineTask,
} from '../offlineDb';
import { getPendingUploadCount } from '../uploadQueue';
import { ensureItemDoc, prefetchItemDoc, type ItemDocResult } from './contentLoader';
import { loadWorkspaceData } from './dataLoader';
import { SyncEventEmitter } from './events';
import { persistHLCState, restoreHLCState } from './hlcState';
import {
  recordLocalItemChange,
  recordLocalMove,
  recordLocalNest,
  recordLocalPromote,
  recordLocalTaskChange,
  type TaskChange,
  recordLocalTrash,
  type ItemChangeOptions,
  type ItemInput,
} from './localOperations';
import { cancelUnsentCopy, copyRoots, type CopyHandle } from './copyOutcomes';
import { dropUnsentCopy, recordLocalCopy, recordLocalDemote, recordLocalRestore } from './optimisticOperations';
import { processQueue } from './queueProcessor';
import { discardRejectedItem, listNotSaved, retryRejectedItem, type NotSavedItem } from './rejected';
import { applyServerItem } from './serverResult';
import { RealtimeManager } from './sseManager';
import type { DataChangeEvent, LoadOptions, LoadResult, SyncEngineState, SyncEvent, SyncEventListener } from './types';
import { stripItemMetadata, stripTaskMetadata } from './utils';

export type { DataChangeEvent, LoadOptions, LoadResult, SyncEngineState, SyncEvent, SyncEventListener } from './types';
export type { ItemDocResult } from './contentLoader';
export type { ItemChangeOptions, ItemInput } from './localOperations';
export { NotInSyncSetError } from './localOperations';
export type { NotSavedItem } from './rejected';
export type { CopyHandle } from './copyOutcomes';

/** A tab hidden for less than this keeps its realtime connection, so nothing is fetched on return (ms). */
const FREEZE_THRESHOLD_MS = 30_000;
/** A tab hidden for this long reloads the whole sync set on return (ms). */
const LONG_SLEEP_THRESHOLD_MS = 5 * 60_000;
/** How long a load waits for the realtime subscriptions to be confirmed before it fetches anyway (ms). */
const REALTIME_CONFIRM_WAIT_MS = 5_000;

/** The sync engine of this browser. */
export class SyncEngine {
  /** Shared with the queue processor, which holds it while it runs so two runs never overlap. */
  private processing = { current: false };
  private isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
  private emitter = new SyncEventEmitter();
  private syncTimeout: ReturnType<typeof setTimeout> | null = null;
  private refreshTimeout: ReturnType<typeof setTimeout> | null = null;
  private initialized = false;
  private currentWorkspaceId: string | null = null;
  private realtime: RealtimeManager;
  private lastVisibleTime = Date.now();

  /**
   * Loads that have not started their server fetch yet: they will fetch after a realtime confirmation that comes now, so
   * the confirmation needs no load of its own.
   */
  private loadsBeforeFetch = 0;
  /** Loads that are fetching or merging the server's changes; the sync state says Syncing meanwhile. */
  private serverLoads = 0;

  constructor() {
    this.realtime = new RealtimeManager(
      this.emitter,
      () => this.refreshFromServer(),
      // Changes made before the subscriptions were confirmed were never announced: a load that waited for this fetches
      // them; otherwise a delta load catches up now.
      () => {
        if (this.loadsBeforeFetch === 0) this.refreshFromServer();
      },
    );
  }

  /** A delta load of the current workspace, when online. */
  private refreshFromServer(): void {
    const workspaceId = this.currentWorkspaceId;
    if (workspaceId && this.isOnline) {
      this.load(workspaceId).catch((error: unknown) => devLog('[SyncEngine] Refresh after a realtime start, reconnect or structure change failed:', error));
    }
  }

  private serverLoadListeners = new Set<(running: number) => void>();

  /** Tells the sync state how many loads are bringing in the server's changes. */
  private countServerLoad(delta: 1 | -1): void {
    this.serverLoads += delta;
    for (const listener of this.serverLoadListeners) listener(this.serverLoads);
  }

  /**
   * Follows how many loads are bringing in the server's changes (the device's copy shows meanwhile); the sync state says
   * Syncing while any is. Kept apart from the data events, whose order the stores rely on. Returns the unsubscribe function.
   */
  onServerLoads(listener: (running: number) => void): () => void {
    this.serverLoadListeners.add(listener);
    return () => this.serverLoadListeners.delete(listener);
  }

  // ==========================================================================
  // Lifecycle
  // ==========================================================================

  /** Restores the clock, listens for online and offline, and starts replaying the queue if online. Safe to call twice. */
  async init(): Promise<void> {
    if (this.initialized) return;
    await restoreHLCState();

    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.handleOnline);
      window.addEventListener('offline', this.handleOffline);
      window.addEventListener('visibilitychange', this.handleVisibilityChange);
    }
    this.initialized = true;
    if (this.isOnline) this.scheduleSync();
  }

  /** Removes the listeners and subscriptions. */
  destroy(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.handleOnline);
      window.removeEventListener('offline', this.handleOffline);
      window.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }
    if (this.syncTimeout) clearTimeout(this.syncTimeout);
    if (this.refreshTimeout) clearTimeout(this.refreshTimeout);
    this.emitter.clear();
    this.realtime.stop();
    this.initialized = false;
  }

  /** Subscribes to sync events. Returns the unsubscribe function. */
  subscribe(listener: SyncEventListener): () => void {
    return this.emitter.subscribe(listener);
  }

  setWorkspace(workspaceId: string | null): void {
    this.currentWorkspaceId = workspaceId;
  }

  getWorkspace(): string | null {
    return this.currentWorkspaceId;
  }

  // ==========================================================================
  // Online, offline, visibility
  // ==========================================================================

  private handleVisibilityChange = (): void => {
    if (typeof document === 'undefined') return;
    const now = Date.now();
    if (document.visibilityState === 'hidden') {
      this.lastVisibleTime = now;
      return;
    }

    const elapsed = now - this.lastVisibleTime;
    this.lastVisibleTime = now;
    // A short absence kept the realtime connection; nothing to fetch.
    if (elapsed < FREEZE_THRESHOLD_MS) return;

    const workspaceId = this.currentWorkspaceId;
    if (!this.isOnline || !workspaceId) return;
    const forceFullRefresh = elapsed >= LONG_SLEEP_THRESHOLD_MS;
    devLog('[SyncEngine] Tab was hidden for', Math.round(elapsed / 1000), 's - syncing', forceFullRefresh ? '(forced full refresh)' : '(delta)');

    // Give the network stack a moment after waking.
    setTimeout(() => {
      if (document.visibilityState !== 'visible') return;
      this.load(workspaceId, { forceFullRefresh }).catch((error: unknown) => devLog('[SyncEngine] Refresh on visibility change failed:', error));
    }, 1000);
  };

  private handleOnline = (): void => {
    this.isOnline = true;
    this.emitter.emit({ type: 'online' });
    // iOS fires `online` slightly before requests work, which would fail with status 0.
    setTimeout(() => {
      if (!this.isOnline) return;
      if (this.currentWorkspaceId) {
        this.load(this.currentWorkspaceId).catch((error: unknown) => {
          devLog('[SyncEngine] Failed to sync on reconnect:', error);
          this.scheduleSync();
        });
      } else {
        this.scheduleSync();
      }
    }, 500);
  };

  private handleOffline = (): void => {
    this.isOnline = false;
    this.emitter.emit({ type: 'offline' });
  };

  // ==========================================================================
  // Reading
  // ==========================================================================

  /**
   * Loads the sync set of a workspace: the device's copy is emitted first, then the server's changes are merged in.
   * The workspace becomes the engine's current one.
   */
  async load(workspaceId: string, options?: LoadOptions): Promise<LoadResult> {
    this.currentWorkspaceId = workspaceId;
    // A load that a workspace switch overtook must not emit its rows into the next workspace's stores.
    const scoped = {
      emit: (event: SyncEvent) => {
        if (this.currentWorkspaceId === workspaceId) this.emitter.emit(event);
      },
    };
    const online = this.isOnline;
    if (!online) return loadWorkspaceData(workspaceId, false, scoped, () => this.scheduleSync(), options);

    // Until its server fetch starts the load counts as one that will fetch after a realtime confirmation. The fetch waits
    // for realtime started by `startRealtime` to be confirmed, so every change is in it or announced afterwards; a
    // connection that does not come up holds it back at most `REALTIME_CONFIRM_WAIT_MS`, and its later confirmation then
    // catches up with a delta load.
    let fetching = false;
    const startFetch = () => {
      if (fetching) return;
      fetching = true;
      this.loadsBeforeFetch -= 1;
    };
    const beforeFetch = async () => {
      try {
        if (this.realtime.isConfirming()) await this.realtime.whenConfirmed(REALTIME_CONFIRM_WAIT_MS);
      } finally {
        startFetch();
      }
    };
    this.loadsBeforeFetch += 1;
    // The device's copy is on screen, but the server's changes are not in yet: the sync state says Syncing until they are,
    // so nobody takes the copy for the server's state (and the e2e helpers wait for them).
    this.countServerLoad(1);
    try {
      return await loadWorkspaceData(workspaceId, online, scoped, () => this.scheduleSync(), options, beforeFetch);
    } finally {
      startFetch();
      this.countServerLoad(-1);
    }
  }

  /** Returns an item with its document, fetching the document when the device's copy may be stale. */
  async ensureDoc(itemId: string, forceRefresh = false): Promise<ItemDocResult> {
    return ensureItemDoc(itemId, this.isOnline, forceRefresh);
  }

  /** Starts fetching an item's document ahead of its view (a press on its link), when online; `ensureDoc` takes it up. */
  prefetchDoc(itemId: string): void {
    if (this.isOnline) prefetchItemDoc(itemId);
  }

  // ==========================================================================
  // Realtime
  // ==========================================================================

  /**
   * Starts the realtime subscriptions for the current workspace. A `load` started after this fetches once they are
   * confirmed; when no load waits for that, the confirmation brings a delta load of what changed meanwhile.
   */
  startRealtime(): void {
    if (!this.currentWorkspaceId) {
      devLog('[SyncEngine] Cannot start realtime sync without a workspace');
      return;
    }
    this.realtime.start(this.currentWorkspaceId);
  }

  stopRealtime(): void {
    this.realtime.stop();
  }

  /**
   * Starts watching the contents of a folder (`'root'` for the workspace root). Changes arrive as `folder-changed`
   * events. Calls are counted: every `watchFolder` needs its `unwatchFolder`.
   */
  watchFolder(folderId: string): void {
    this.realtime.watchFolder(folderId);
  }

  unwatchFolder(folderId: string): void {
    this.realtime.unwatchFolder(folderId);
  }

  // ==========================================================================
  // Writing
  // ==========================================================================

  private afterLocalChange(): void {
    this.emitter.emit({ type: 'pending-change' });
    if (this.isOnline) this.scheduleSync();
  }

  private async emitItems(action: DataChangeEvent<Item>['action'], ids: readonly string[]): Promise<void> {
    for (const id of ids) {
      const item = await getLocalItem(id);
      if (item && item._syncStatus !== 'deleted') {
        this.emitter.emit({ type: 'items-changed', data: { action, record: stripItemMetadata(item) } as DataChangeEvent<Item> });
      }
    }
  }

  /**
   * Creates or updates an item locally and queues the push. `input` carries the item's id and workspace plus the
   * fields to set (every field for a create); `options.doc` is the new document as a JSON string.
   */
  async recordItemChange(operation: 'create' | 'update', input: ItemInput, options?: ItemChangeOptions): Promise<OfflineItem> {
    const stored = await recordLocalItemChange(operation, input, options);
    await persistHLCState();
    this.emitter.emit({
      type: 'items-changed',
      data: { action: operation, record: stripItemMetadata(stored) } as DataChangeEvent<Item>,
    });
    if (options?.doc !== undefined) this.emitter.emit({ type: 'doc-changed', data: { id: input.id } });
    this.afterLocalChange();
    return stored;
  }

  /** Moves items into a folder (`'root'` for the workspace root). The server's answer (names, paths) is merged when it replays. */
  async moveItems(workspaceId: string, ids: string[], target: string): Promise<void> {
    await recordLocalMove(workspaceId, ids, target);
    await persistHLCState();
    await this.emitItems('update', ids);
    this.afterLocalChange();
  }

  /** Moves pages under a page, promoting it first when needed (under `folderId`): one queued operation, one server transaction. */
  async nestItems(workspaceId: string, pageId: string, ids: string[], folderId: string): Promise<void> {
    await recordLocalNest(workspaceId, pageId, ids, folderId);
    await persistHLCState();
    await this.emitItems('update', [pageId, folderId, ...ids]);
    this.afterLocalChange();
  }

  /**
   * The rows of items the device does not keep: the ones the caller has in hand, else (online) the server's. They let a copy
   * or a restore show its effect at once instead of when it replays.
   */
  private async rowsNotHeld(ids: readonly string[], given: readonly Item[]): Promise<Map<string, Item>> {
    const rows = new Map<string, Item>();
    for (const id of ids) {
      if (await getLocalItem(id)) continue;
      let row: Item | null | undefined = given.find((item) => item.id === id);
      if (!row && this.isOnline) row = await fetchItem(id).catch(() => null);
      if (row) rows.set(id, row);
    }
    return rows;
  }

  /**
   * Queues a deep copy of the items into a folder. Copies of what the device holds show at once under temporary ids; the
   * server's copies (with their own ids) replace them when the operation replays. Returns the handle `undoCopy` takes.
   */
  async copyItems(workspaceId: string, ids: string[], target: string, rows: readonly Item[] = [], listedNames: readonly string[] = []): Promise<CopyHandle> {
    const copy = await recordLocalCopy(workspaceId, ids, target, await this.rowsNotHeld(ids, rows), listedNames);
    await persistHLCState();
    await this.emitItems('create', copy.tempIds);
    this.afterLocalChange();
    return copy;
  }

  /**
   * Undoes a copy. A copy still waiting in the queue is dropped with its temporary copies, as if it never
   * happened; one that is being sent or was sent is waited for, and the copies the server made go to the trash (like
   * Finder). Resolves with the ids that left the device's view.
   */
  async undoCopy(workspaceId: string, copy: CopyHandle): Promise<string[]> {
    if (cancelUnsentCopy(copy.opId)) {
      await dropUnsentCopy(workspaceId, copy);
      for (const id of copy.tempIds) this.emitter.emit({ type: 'items-changed', data: { action: 'delete', recordId: id } as DataChangeEvent<Item> });
      return copy.tempIds;
    }
    // Sent but not answered: the temporary copies go at once, so the copies do not show again while the answer comes.
    await dropUnsentCopy(workspaceId, { opId: '', tempIds: copy.tempIds });
    for (const id of copy.tempIds) this.emitter.emit({ type: 'items-changed', data: { action: 'delete', recordId: id } as DataChangeEvent<Item> });
    const roots = await copyRoots(copy.opId);
    for (const id of roots) await this.trashItem(workspaceId, id);
    return [...copy.tempIds, ...roots];
  }

  /** Queues turning a page into a folder with the page as its index. */
  async promoteItem(workspaceId: string, id: string, folderId: string = generateId()): Promise<void> {
    // The folder exists on the device now, under the id the server will be asked to use.
    await recordLocalPromote(workspaceId, id, folderId);
    await persistHLCState();
    await this.emitItems('update', [id, folderId]);
    this.afterLocalChange();
  }

  /** Turns a page folder that holds only its index back into the page, locally at once. `folderId` is the folder. */
  async demoteItem(workspaceId: string, folderId: string): Promise<void> {
    const pageId = await recordLocalDemote(workspaceId, folderId);
    await persistHLCState();
    this.emitter.emit({ type: 'items-changed', data: { action: 'delete', recordId: folderId } as DataChangeEvent<Item> });
    await this.emitItems('update', [pageId]);
    this.afterLocalChange();
  }

  /** Restores an item from the trash: an item this device trashed comes back at once, any other when the restore replays. */
  async restoreItem(workspaceId: string, id: string, row?: Item): Promise<void> {
    const held = row ?? (await this.rowsNotHeld([id], [])).get(id);
    const restored = await recordLocalRestore(workspaceId, id, held);
    await persistHLCState();
    await this.emitItems('create', restored);
    this.afterLocalChange();
  }

  /** Trashes an item and everything below it: they disappear from the device now and from the server when it replays. */
  async trashItem(workspaceId: string, id: string): Promise<void> {
    const ids = await recordLocalTrash(workspaceId, id);
    await persistHLCState();
    for (const removed of ids) this.emitter.emit({ type: 'items-changed', data: { action: 'delete', recordId: removed } as DataChangeEvent<Item> });
    this.afterLocalChange();
  }

  /** The items the server refused to create, which the device keeps as "Not saved". */
  listNotSaved(workspaceId: string): Promise<NotSavedItem[]> {
    return listNotSaved(workspaceId);
  }

  /** Queues the create of a "Not saved" item (and of the refused items inside it) again. */
  async retryNotSaved(id: string): Promise<void> {
    const ids = await retryRejectedItem(id);
    if (ids.length === 0) return;
    await persistHLCState();
    await this.emitItems('update', ids);
    this.emitter.emit({ type: 'not-saved-changed' });
    this.afterLocalChange();
  }

  /**
   * Stores the answer of a request made straight to the server (a move that settled name clashes, its undo): the items as
   * they are now, and the ids of items that left (trashed to make room).
   */
  async mergeServerItems(items: readonly Item[], goneIds: readonly string[] = []): Promise<void> {
    for (const id of goneIds) {
      if (!(await getLocalItem(id))) continue;
      await deleteLocalItem(id);
      this.emitter.emit({ type: 'items-changed', data: { action: 'delete', recordId: id } as DataChangeEvent<Item> });
    }
    for (const item of items) await applyServerItem(item, this.emitter);
  }

  /** Removes a "Not saved" item, and what is inside it, from the device. */
  async discardNotSaved(id: string): Promise<void> {
    const ids = await discardRejectedItem(id);
    for (const removed of ids) this.emitter.emit({ type: 'items-changed', data: { action: 'delete', recordId: removed } as DataChangeEvent<Item> });
    this.emitter.emit({ type: 'not-saved-changed' });
    this.afterLocalChange();
  }

  /** Creates, updates or deletes a task locally and queues the push. */
  async recordTaskChange(operation: 'create' | 'update' | 'delete', task: TaskChange, changedFields?: string[]): Promise<OfflineTask> {
    const stored = await recordLocalTaskChange(operation, task, changedFields);
    // Told before the clock is saved: a delete's event that waited for the save arrived after an Undo had made the task again, and removed it.
    this.emitter.emit({
      type: 'tasks-changed',
      data: (operation === 'delete'
        ? { action: 'delete', recordId: task.id }
        : { action: operation, record: stripTaskMetadata(stored) }) as DataChangeEvent<TaskRecord>,
    });
    await persistHLCState();
    this.afterLocalChange();
    return stored;
  }

  // ==========================================================================
  // Queue
  // ==========================================================================

  private scheduleSync(delayMs: number = CONNECTION.SYNC_DEBOUNCE_MS): void {
    if (this.syncTimeout) clearTimeout(this.syncTimeout);
    this.syncTimeout = setTimeout(() => {
      if (this.currentWorkspaceId) void this.processQueue(this.currentWorkspaceId);
    }, delayMs);
  }

  /** A structural operation may have changed which folders belong to the sync set: reload (delta) soon. */
  private requestRefresh = (): void => {
    if (this.refreshTimeout) clearTimeout(this.refreshTimeout);
    this.refreshTimeout = setTimeout(() => {
      const workspaceId = this.currentWorkspaceId;
      if (workspaceId && this.isOnline) {
        this.load(workspaceId).catch((error: unknown) => devLog('[SyncEngine] Refresh after a structural change failed:', error));
      }
    }, 1000);
  };

  /** Replays the queued operations of a workspace (default: the current one) and uploads queued assets. */
  async processQueue(workspaceId?: string): Promise<void> {
    const target = workspaceId ?? this.currentWorkspaceId;
    if (!target) return;
    await processQueue({
      workspaceId: target,
      isOnline: this.isOnline,
      isProcessingRef: this.processing,
      emitter: this.emitter,
      scheduleSync: (delay) => this.scheduleSync(delay),
      requestRefresh: this.requestRefresh,
    });
  }

  /** Replays the queue now. Throws when offline. */
  async forceSync(workspaceId?: string): Promise<void> {
    if (!this.isOnline) throw new Error('Cannot sync while offline');
    await this.processQueue(workspaceId);
  }

  /** The current state: connection, activity and how many changes (operations and assets) wait to sync. */
  async getState(workspaceId?: string): Promise<SyncEngineState> {
    const [operations, uploads] = await Promise.all([getPendingCount(workspaceId), getPendingUploadCount(workspaceId)]);
    return { isOnline: this.isOnline, isSyncing: this.processing.current, pendingCount: operations + uploads, errors: [] };
  }

  /** Removes the current workspace's data from the device and stops realtime (sign-out, workspace switch). */
  async clearWorkspace(): Promise<void> {
    this.stopRealtime();
    if (this.currentWorkspaceId) await clearWorkspaceData(this.currentWorkspaceId);
    this.currentWorkspaceId = null;
  }
}

/** The sync engine singleton. */
export const syncEngine = new SyncEngine();
