/**
 * @file dataLoader.ts
 * @description Loads a workspace's sync set into IndexedDB: the device's copy first (instant UI), then the server's
 * changes, merged with whatever was edited offline.
 * Ported from planneer@a73f6b2:frontend/src/lib/syncEngine/dataLoader.ts
 *
 * What syncs: native items (pages, task lists, whiteboards) and tasks fully, folders only when they hold native items.
 * Items arrive without their documents, which load on demand (contentLoader).
 * Used by: the engine.
 */
import { fetchItemsByIds, fetchSyncSet, fetchSyncSetIds, fetchSyncSetSince } from '@/api/itemsApi';
import type { Item } from '@/items/types';
import * as taskRecordsApi from '@/api/taskRecordsApi';
import type { TaskRecord } from '@/api/taskRecordsApi';
import { docMergeOf, inSyncSet } from '@/items/registry';
import { devLog, devWarn } from '@/lib/config';
import { tick, type HLCTimestamp } from '../crdt';
import {
  deleteLocalItem,
  getLocalDoc,
  getLocalItem,
  getLocalItems,
  getLocalTask,
  getLocalTasks,
  getSyncMeta,
  offlineDb,
  saveLocalItem,
  saveLocalTask,
  updateSyncMeta,
} from '../offlineDb';
import { isDocPending } from './docMerge';
import type { SyncEventEmitter } from './events';
import { mergeServerItem, mergeServerTask } from './itemMerge';
import { isOlderThanKnown, mergedSince, noteMergedVersion } from './serverResult';
import type { DataChangeEvent, LoadOptions, LoadResult } from './types';
import { parseServerTime, runExclusive, stripItemMetadata, stripTaskMetadata } from './utils';

/** The newest `updated` among the records, or the fallback when there are none. */
function newestUpdated(records: ReadonlyArray<{ updated?: string }>, fallback?: string): string | undefined {
  let newest = fallback;
  for (const record of records) {
    if (record.updated && (!newest || parseServerTime(record.updated) > parseServerTime(newest))) newest = record.updated;
  }
  return newest;
}

/**
 * How far back a delta fetch reaches before the last sync point (ms). A record can become visible after one with a later
 * `updated` (its transaction committed later); the overlap fetches it anyway. It uses only the server's times, so the
 * device's clock does not matter, and merging a version again changes nothing.
 */
export const DELTA_OVERLAP_MS = 2000;

/** The sync point moved back by the overlap, in PocketBase's format; unparsable values are kept as they are. */
function withOverlap(since: string | undefined): string | undefined {
  const time = parseServerTime(since);
  if (!since || time === 0) return since;
  return new Date(time - DELTA_OVERLAP_MS).toISOString().replace('T', ' ');
}

function serverHLC(updated: string | undefined): HLCTimestamp {
  return { ts: parseServerTime(updated) || Date.now(), counter: 0, node: 'server' };
}

/**
 * Merges server items into IndexedDB. Items the user trashed on this device are left alone, trashed or out-of-set
 * items are removed, the rest merge by field (see itemMerge).
 */
export async function mergeServerItems(serverItems: readonly Item[]): Promise<void> {
  for (const server of serverItems) {
    await runExclusive(async () => {
      const local = await getLocalItem(server.id);
      if (local?._syncStatus === 'deleted') return;
      // A realtime event or this device's own write brought a newer version while this one was being fetched.
      if (local && isOlderThanKnown(server.id, server.updated)) return;
      if (server.deleted !== '' || !inSyncSet(server)) {
        if (local) await deleteLocalItem(server.id);
        return;
      }
      const docPending = docMergeOf(server.type) === 'whole' && isDocPending(await getLocalDoc(server.id));
      await saveLocalItem(mergeServerItem(local, server, serverHLC(server.updated), docPending));
      noteMergedVersion(server.id, server.updated);
    });
  }
}

/** Merges server tasks into IndexedDB. */
export async function mergeServerTasks(serverTasks: readonly TaskRecord[]): Promise<void> {
  for (const server of serverTasks) {
    await runExclusive(async () => {
      const local = await getLocalTask(server.id);
      if (local?._syncStatus === 'deleted') return;
      if (local && isOlderThanKnown(server.id, server.updated)) return;
      await saveLocalTask(mergeServerTask(local, server, serverHLC(server.updated)));
      noteMergedVersion(server.id, server.updated);
    });
  }
}

/**
 * Brings the device's item set in line with the server's list of ids: removes items that are gone, and fetches items
 * the delta missed. Trashing, restoring and purging write rows without touching `updated`, so ids are the only
 * reliable signal for them.
 */
async function reconcileItems(workspaceId: string): Promise<void> {
  try {
    const askedAt = Date.now();
    const serverIds = new Set(await fetchSyncSetIds(workspaceId));
    const local = await getLocalItems(workspaceId);
    const localIds = new Set<string>();

    for (const item of local) {
      if (item._syncStatus === 'pending' || item._syncStatus === 'rejected') {
        localIds.add(item.id);
      } else if (!serverIds.has(item.id) && !mergedSince(item.id, askedAt)) {
        await deleteLocalItem(item.id);
      } else {
        localIds.add(item.id);
      }
    }
    const missing = [...serverIds].filter((id) => !localIds.has(id));
    if (missing.length > 0) {
      devLog(`[SyncEngine] Fetching ${missing.length} items the delta did not include`);
      await mergeServerItems(await fetchItemsByIds(missing));
    }
  } catch (error) {
    devWarn('[SyncEngine] Item reconciliation failed:', error);
  }
}

/** Removes tasks deleted on another device while this one was away. Tasks are deleted for good, so ids are enough. */
async function reconcileTasks(workspaceId: string): Promise<void> {
  try {
    const askedAt = Date.now();
    const serverIds = new Set(await taskRecordsApi.fetchTaskIds(workspaceId));
    for (const task of await getLocalTasks(workspaceId)) {
      // A task a realtime event brought in after the list was asked for is not in it, and stays.
      if (task._syncStatus !== 'pending' && !serverIds.has(task.id) && !mergedSince(task.id, askedAt)) await offlineDb.tasks.delete(task.id);
    }
  } catch (error) {
    devWarn('[SyncEngine] Task reconciliation failed:', error);
  }
}

/**
 * Loads the sync set of a workspace.
 *
 * 1. Emit the device's copy at once, if there is one and a load before it finished (online; offline any copy).
 * 2. Offline: done. Online: wait for `beforeFetch` (the engine's realtime confirmation), then fetch the changes since the
 *    last sync, with a small overlap (or everything on a first load or a forced refresh).
 * 3. Merge them into IndexedDB, reconcile ids, emit the merged state and schedule the push of pending operations.
 */
export async function loadWorkspaceData(
  workspaceId: string,
  isOnline: boolean,
  emitter: Pick<SyncEventEmitter, 'emit'>,
  scheduleSync: (delayMs?: number) => void,
  options: LoadOptions = {},
  beforeFetch: () => Promise<void> = async () => {},
): Promise<LoadResult> {
  const forceFullRefresh = options.forceFullRefresh ?? false;
  devLog('[SyncEngine] Loading workspace data:', workspaceId, forceFullRefresh ? '(forced refresh)' : '');

  const localItems = await getLocalItems(workspaceId);
  const localTasks = await getLocalTasks(workspaceId);
  const itemsMeta = await getSyncMeta('items', workspaceId);
  const tasksMeta = await getSyncMeta('tasks', workspaceId);

  const cachedItems = localItems.map(stripItemMetadata);
  const cachedTasks = localTasks.map(stripTaskMetadata);
  const hasCache = cachedItems.length > 0 || cachedTasks.length > 0;

  const emitAll = (items: Item[], tasks: TaskRecord[]) => {
    emitter.emit({ type: 'tasks-changed', data: { action: 'bulk-load', records: tasks } as DataChangeEvent<TaskRecord> });
    emitter.emit({ type: 'items-changed', data: { action: 'bulk-load', records: items } as DataChangeEvent<Item> });
  };

  // A copy left by a first load that was cut off (a reload before the server's set was all in) has no sync record yet: drawn
  // at once it would be a part of the workspace that the rest then pushes around (Today's overdue strip arriving above the
  // columns). Online, such a copy waits for the server; offline, or when the server fails, it is the best there is.
  const cacheComplete = itemsMeta !== undefined && tasksMeta !== undefined;
  const cacheShown = hasCache && (cacheComplete || !isOnline);
  if (cacheShown) emitAll(cachedItems, cachedTasks);

  if (!isOnline) {
    emitter.emit({ type: 'data-loaded', data: { fromCache: true } });
    return { tasks: cachedTasks, items: cachedItems, fromCache: true };
  }

  try {
    await beforeFetch();
    const itemsSince = !forceFullRefresh && localItems.length > 0 ? itemsMeta?.lastServerTimestamp : undefined;
    const tasksSince = !forceFullRefresh && localTasks.length > 0 ? tasksMeta?.lastServerTimestamp : undefined;
    const itemsFrom = withOverlap(itemsSince);
    const tasksFrom = withOverlap(tasksSince);

    const serverItems = itemsFrom ? await fetchSyncSetSince(workspaceId, itemsFrom) : await fetchSyncSet(workspaceId);
    const serverTasks = tasksFrom ? await taskRecordsApi.fetchTasksSince(workspaceId, tasksFrom) : await taskRecordsApi.fetchTasks(workspaceId);
    devLog('[SyncEngine] Fetched from server:', { items: serverItems.length, tasks: serverTasks.length, delta: Boolean(itemsSince) });

    await mergeServerItems(serverItems);
    await mergeServerTasks(serverTasks);
    await updateSyncMeta('items', workspaceId, newestUpdated(serverItems, itemsSince));
    await updateSyncMeta('tasks', workspaceId, newestUpdated(serverTasks, tasksSince));

    // The clock moves past everything just merged.
    tick();
    await Promise.all([reconcileItems(workspaceId), reconcileTasks(workspaceId)]);

    // Read and announce in one exclusive section: a local change that lands between the read and the announcement would
    // otherwise be overwritten in the stores by this older snapshot (its own announcement came first), and nothing would
    // put it back, so a move or rename made while the workspace loads showed the old value until the next reload.
    const { items, tasks } = await runExclusive(async () => {
      const latestItems = (await getLocalItems(workspaceId)).map(stripItemMetadata);
      const latestTasks = (await getLocalTasks(workspaceId)).map(stripTaskMetadata);
      emitAll(latestItems, latestTasks);
      return { items: latestItems, tasks: latestTasks };
    });

    scheduleSync();
    emitter.emit({ type: 'data-loaded', data: { fromCache: false } });
    return { tasks, items, fromCache: false };
  } catch (error) {
    devLog('[SyncEngine] Failed to fetch from server:', error);
    if (hasCache) {
      if (!cacheShown) emitAll(cachedItems, cachedTasks);
      emitter.emit({ type: 'data-loaded', data: { fromCache: true } });
      return { tasks: cachedTasks, items: cachedItems, fromCache: true };
    }
    throw error;
  }
}
