/**
 * @file sseManager.ts
 * @description Realtime subscriptions: item and task changes merge into IndexedDB and the stores, and the folders the UI
 * reports as open announce changes to their contents.
 * Ported from planneer@a73f6b2:frontend/src/lib/syncEngine/sseManager.ts
 *
 * Folder subscriptions are per folder and reference counted: `watchFolder` and `unwatchFolder` come in pairs from the
 * views that show a folder. Listings refresh on the `folder-changed` events. After a dropped connection
 * comes back, every watched folder gets a `folder-changed` event and the engine reloads, since events were lost. The
 * workspace's structure topic (`folders/structure:<workspace>`) tells it to reload after moves, copies, trash and
 * restore made elsewhere, which the server writes with SQL and announces with no per-item events.
 *
 * A subscription hears only changes made after the server confirmed it. `start` reports that confirmation (`confirmed`),
 * so the engine fetches what changed between its last fetch and then, and a load can wait for it before it fetches
 * (`whenConfirmed`): without that, a task ticked on another device in that gap stayed open here until a reload.
 * Used by: the engine.
 */
import { subscribeToFolder, subscribeToItems, subscribeToReconnect, type ItemEvent } from '@/api/itemsApi';
import { subscribeToTasks, type TaskRecord } from '@/api/taskRecordsApi';
import type { Item } from '@/items/types';
import { devLog, devWarn } from '@/lib/config';
import type { SyncEventEmitter } from './events';
import { withRecordLock } from './recordLocks';
import { handleRemoteItemChange, handleRemoteTaskChange } from './remoteHandlers';
import { isKnownServerVersion } from './serverResult';
import { ROOT_FOLDER, type DataChangeEvent } from './types';
import { stripItemMetadata, stripTaskMetadata } from './utils';

/** How long the manager waits after a structure signal before reloading, so a burst of signals costs one reload. */
export const STRUCTURE_REFRESH_DELAY_MS = 1000;

/** The subscriptions `start` waits for before it reports them confirmed: items, tasks and the structure topic. */
const CORE_SUBSCRIPTIONS = 3;

export class RealtimeManager {
  private unsubscribers: Array<() => void> = [];
  private workspaceId: string | null = null;
  /** Folder watches by folder, with how many views hold each. */
  private watching = new Map<string, number>();
  private folderUnsubscribers = new Map<string, () => void>();

  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  /** Counts the starts and stops, so a confirmation that comes after a stop or a newer start is ignored. */
  private generation = 0;
  /** Set from `start` until its subscriptions are confirmed (or failed). */
  private confirming: { promise: Promise<void>; resolve: () => void } | null = null;

  /**
   * `refresh` reloads the workspace: after the connection came back (events sent meanwhile were lost), and after the
   * server's structure signal (a move, copy, trash, restore, promote or demote, which send no per-item events).
   * `confirmed` is called once the subscriptions of a `start` are confirmed: changes made before that were not announced.
   */
  constructor(
    private emitter: SyncEventEmitter,
    private refresh: () => void = () => {},
    private confirmed: () => void = () => {},
  ) {}

  /** True from `start` until the server confirmed its subscriptions (or they failed). */
  isConfirming(): boolean {
    return this.confirming !== null;
  }

  /**
   * Resolves once the subscriptions of the last `start` are confirmed (true), at once when none are pending, or with false
   * after `timeoutMs`, so a connection that does not come up never holds a load back.
   */
  async whenConfirmed(timeoutMs: number): Promise<boolean> {
    const pending = this.confirming;
    if (!pending) return true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<boolean>((resolve) => (timer = setTimeout(() => resolve(false), timeoutMs)));
    try {
      return await Promise.race([pending.promise.then(() => true), timedOut]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Structure signals come in bursts (a bulk move signals once per batch); one reload covers them. */
  private scheduleRefresh(): void {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null;
      this.refresh();
    }, STRUCTURE_REFRESH_DELAY_MS);
  }

  /** The topic of a folder: its id, or `root:<workspace>` for the workspace root. */
  private topicOf(folderId: string): string | null {
    if (folderId !== ROOT_FOLDER) return folderId;
    return this.workspaceId ? `root:${this.workspaceId}` : null;
  }

  /**
   * `relist`: the folder's listing was loaded before this subscription (a folder watched before realtime started), so once
   * the subscription is confirmed the listing is checked again for changes made in between.
   */
  private subscribeFolder(folderId: string, relist = false): void {
    const topic = this.topicOf(folderId);
    if (!topic || this.folderUnsubscribers.has(folderId)) return;
    const generation = this.generation;
    const changed = (count: number) => this.emitter.emit({ type: 'folder-changed', data: { folder: folderId, changed: count } });
    const onReady = (confirmed: boolean) => {
      if (confirmed && generation === this.generation && this.watching.has(folderId)) changed(0);
    };
    this.folderUnsubscribers.set(folderId, subscribeToFolder(topic, (event) => changed(event.changed), relist ? onReady : undefined));
  }

  /** Starts watching a folder's contents. Calls are counted; the subscription ends with the last `unwatchFolder`. */
  watchFolder(folderId: string): void {
    const count = this.watching.get(folderId) ?? 0;
    this.watching.set(folderId, count + 1);
    if (count === 0 && this.workspaceId) this.subscribeFolder(folderId);
  }

  unwatchFolder(folderId: string): void {
    const count = this.watching.get(folderId);
    if (!count) return;
    if (count > 1) {
      this.watching.set(folderId, count - 1);
      return;
    }
    this.watching.delete(folderId);
    this.folderUnsubscribers.get(folderId)?.();
    this.folderUnsubscribers.delete(folderId);
  }

  /**
   * Handles events of one record one after the other, and after any operation of the device for that record, so a slow
   * fetch cannot be overtaken by the next event and an echo is recognised once the write it echoes is stored.
   */
  private handle(id: string, work: () => Promise<void>): void {
    void withRecordLock(id, work).catch((error: unknown) => devWarn('[SyncEngine] Realtime handler failed:', error));
  }

  private onItem(event: ItemEvent): void {
    const id = event.item.id;
    if (event.item.workspace !== this.workspaceId) return;
    this.emitter.emit({ type: 'sync-complete', data: { pendingCount: -1 } }); // -1: keep the pending count

    this.handle(id, async () => {
      if (event.action !== 'delete' && isKnownServerVersion(id, event.item.updated)) {
        devLog(`[SyncEngine] Ignoring realtime ${event.action} for item ${id} (already known)`);
        return;
      }
      const { item, docChanged } = await handleRemoteItemChange(event);
      if (item) {
        this.emitter.emit({
          type: 'items-changed',
          data: { action: event.action === 'create' ? 'create' : 'update', record: stripItemMetadata(item) } as DataChangeEvent<Item>,
        });
      } else if (event.action === 'delete' || event.item.deleted !== '') {
        this.emitter.emit({ type: 'items-changed', data: { action: 'delete', recordId: id } as DataChangeEvent<Item> });
      }
      if (docChanged) this.emitter.emit({ type: 'doc-changed', data: { id } });
    });
  }

  private onTask(action: 'create' | 'update' | 'delete', task: TaskRecord): void {
    if (task.workspace !== this.workspaceId) return;
    this.emitter.emit({ type: 'sync-complete', data: { pendingCount: -1 } });

    this.handle(task.id, async () => {
      if (action !== 'delete' && isKnownServerVersion(task.id, task.updated)) return;
      const merged = await handleRemoteTaskChange(action, task);
      this.emitter.emit({
        type: 'tasks-changed',
        data: (merged
          ? { action: action === 'delete' ? 'update' : action, record: stripTaskMetadata(merged) }
          : { action: 'delete', recordId: task.id }) as DataChangeEvent<TaskRecord>,
      });
    });
  }

  /**
   * Subscribes to items and tasks, and to every folder that is being watched. Once the server confirmed the item, task and
   * structure subscriptions, `confirmed` is called (not when they failed: then no events come at all).
   */
  start(workspaceId: string): void {
    this.stop();
    this.workspaceId = workspaceId;
    devLog('[SyncEngine] Starting realtime sync for workspace:', workspaceId);
    const generation = this.generation;
    let resolve = () => {};
    const promise = new Promise<void>((done) => (resolve = done));
    const confirming = { promise, resolve };
    this.confirming = confirming;
    let waiting = CORE_SUBSCRIPTIONS;
    let anyConfirmed = false;
    const ready = (confirmed: boolean) => {
      if (generation !== this.generation) return;
      anyConfirmed ||= confirmed;
      waiting -= 1;
      if (waiting > 0) return;
      this.confirming = null;
      // Told before the waiting loads resume, so the engine sees that a load still has to fetch.
      if (anyConfirmed) this.confirmed();
      confirming.resolve();
    };
    this.unsubscribers.push(subscribeToItems((event) => this.onItem(event), ready));
    this.unsubscribers.push(subscribeToTasks((action, task) => this.onTask(action, task), ready));
    this.unsubscribers.push(subscribeToReconnect(() => this.reconnected()));
    this.unsubscribers.push(subscribeToFolder(`structure:${workspaceId}`, () => this.scheduleRefresh(), ready));
    for (const folderId of this.watching.keys()) this.subscribeFolder(folderId, true);
  }

  /** The connection came back: open folders may have missed events, so their listings start over, and the sync set reloads. */
  private reconnected(): void {
    devLog('[SyncEngine] Realtime reconnected; refreshing');
    for (const folder of this.watching.keys()) this.emitter.emit({ type: 'folder-changed', data: { folder, changed: 0 } });
    this.refresh();
  }

  /** Ends every subscription. The folders being watched are remembered and resubscribed by the next `start`. */
  stop(): void {
    this.generation += 1;
    // A load waiting for the confirmation goes ahead.
    this.confirming?.resolve();
    this.confirming = null;
    for (const unsubscribe of [...this.unsubscribers, ...this.folderUnsubscribers.values()]) {
      try {
        unsubscribe();
      } catch (e) {
        devLog('[SyncEngine] Error unsubscribing:', e);
      }
    }
    this.unsubscribers = [];
    this.folderUnsubscribers.clear();
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = null;
  }
}
