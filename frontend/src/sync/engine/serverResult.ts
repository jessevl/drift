/**
 * @file serverResult.ts
 * @description Merges the server's authoritative answer to a queued operation (the items a move, copy, promote, demote,
 * restore or create returned) back into IndexedDB and the stores.
 *
 * The server may have renamed an item (extension, name clash) or changed its path. Its answer wins, except for
 * fields that later queued operations still have to push.
 * Used by: sync operations.
 */
import { markOnServer } from '@/lib/serverKnown';
import type { Item } from '@/items/types';
import { inSyncSet } from '@/items/registry';
import { snapshotFields, mergeFieldsOf, syncedItem } from './itemMerge';
import { tick } from '../crdt';
import { rewriteDescendantPaths } from './localOperations';
import { deleteLocalItem, getLocalItem, offlineDb, saveLocalItem, type OfflineItem } from '../offlineDb';
import type { SyncEventEmitter } from './events';
import type { DataChangeEvent } from './types';
import { parseServerTime, runExclusive, stripItemMetadata } from './utils';

/**
 * Server versions (`updated`, ms) of records, kept to tell a realtime event that merely echoes this device's own write from a
 * change by another device. `own` holds the exact versions this device wrote; `merged` the newest version whose content
 * the device has fully taken in (a fetch or a merge). An event is an echo or a duplicate when its version is one of ours or
 * is not newer than what was merged. A change by another device that slips in just before our write is neither, so it is
 * still processed.
 */
const ownVersions = new Map<string, Set<number>>();
const mergedVersions = new Map<string, number>();
/** When (device time, ms) each record was last merged, so a reconciliation does not drop a record that arrived after it asked. */
const mergedAt = new Map<string, number>();

/** Remembers the version this device's own write produced. */
export function noteOwnVersion(id: string, updated: string | undefined): void {
  const time = parseServerTime(updated);
  if (time === 0) return;
  const versions = ownVersions.get(id) ?? new Set<number>();
  versions.add(time);
  ownVersions.set(id, versions);
  trim(ownVersions);
}

/** Remembers that the device has taken in the record at this version. */
export function noteMergedVersion(id: string, updated: string | undefined): void {
  const time = parseServerTime(updated);
  if (time > (mergedVersions.get(id) ?? 0)) mergedVersions.set(id, time);
  trim(mergedVersions);
  mergedAt.set(id, Date.now());
  trim(mergedAt);
}

/** Whether the record was merged at or after `time` (device time, ms). */
export function mergedSince(id: string, time: number): boolean {
  return (mergedAt.get(id) ?? -1) >= time;
}

/**
 * True when the version is older than one the device already merged or wrote itself: a fetch that a realtime event or
 * the device's own write overtook, which must not put the older values back.
 */
export function isOlderThanKnown(id: string, updated: string | undefined): boolean {
  const time = parseServerTime(updated);
  if (time === 0) return false;
  let known = mergedVersions.get(id) ?? 0;
  for (const own of ownVersions.get(id) ?? []) known = Math.max(known, own);
  return time < known;
}

function trim(map: Map<string, unknown>): void {
  // Entries only matter in the moments after a write; drop the oldest half when the map grows large.
  if (map.size > 5000) for (const key of [...map.keys()].slice(0, 2500)) map.delete(key);
}

/** True when a realtime event for the record carries nothing new to this device. */
export function isKnownServerVersion(id: string, updated: string | undefined): boolean {
  const time = parseServerTime(updated);
  if (time === 0) return false;
  return Boolean(ownVersions.get(id)?.has(time)) || time <= (mergedVersions.get(id) ?? 0);
}

/** Whether any queued operation other than `excludeOpId` still concerns the item. */
export async function hasOtherPendingOps(workspaceId: string, itemId: string, excludeOpId?: string): Promise<boolean> {
  const count = await offlineDb.syncQueue
    .where('workspaceId')
    .equals(workspaceId)
    .filter((op) => {
      if (op.id === excludeOpId) return false;
      if (op.recordId === itemId) return true;
      const ids = op.data?.ids;
      return Array.isArray(ids) && ids.includes(itemId);
    })
    .count();
  return count > 0;
}

/** Stores the server's item. Items that left the sync set (trashed, or a folder without native items) are removed from the device; the event says whether they still exist. */
export function applyServerItem(server: Item, emitter: SyncEventEmitter, excludeOpId?: string): Promise<OfflineItem | null> {
  return runExclusive(() => storeServerItem(server, emitter, excludeOpId));
}

async function storeServerItem(server: Item, emitter: SyncEventEmitter, excludeOpId: string | undefined): Promise<OfflineItem | null> {
  noteOwnVersion(server.id, server.updated);
  markOnServer(server.id);
  const local = await getLocalItem(server.id);

  // An item that is no longer in the sync set (an empty folder the server has confirmed) leaves the device, unless changes of
  // it are still queued (a rename made while the create was in flight): those need the local copy to be pushed.
  const leaving = server.deleted !== '' || !inSyncSet(server);
  if (leaving && !(server.deleted === '' && local && (await hasOtherPendingOps(server.workspace, server.id, excludeOpId)))) {
    if (local) {
      await deleteLocalItem(server.id);
      // An item that only left the sync set still exists: the record tells the drive store to keep listing it, so a folder
      // just made does not vanish from its listing for a moment.
      const stillExists = server.deleted === '';
      emitter.emit({ type: 'items-changed', data: { action: 'delete', recordId: server.id, ...(stillExists ? { record: server } : {}) } as DataChangeEvent<Item> });
    }
    return null;
  }

  let stored: OfflineItem;
  if (local && (await hasOtherPendingOps(server.workspace, server.id, excludeOpId))) {
    // Later operations still push the local values of the tracked fields; only what the server manages is replaced.
    const fields = mergeFieldsOf(server.type);
    stored = { ...server, _syncStatus: local._syncStatus, _hlc: local._hlc, _fieldHLCs: local._fieldHLCs };
    const storedRecord = stored as unknown as Record<string, unknown>;
    const localRecord = local as unknown as Record<string, unknown>;
    for (const field of fields) {
      if (field in localRecord) storedRecord[field] = localRecord[field];
    }
    stored._base = snapshotFields(server as unknown as Record<string, unknown>, fields);
  } else {
    stored = syncedItem(server, tick());
  }

  if (local && local.path !== server.path) {
    await rewriteDescendantPaths(server.workspace, `${local.path}${server.id}/`, `${server.path}${server.id}/`);
  }
  await saveLocalItem(stored);
  emitter.emit({
    type: 'items-changed',
    data: { action: local ? 'update' : 'create', record: stripItemMetadata(stored) } as DataChangeEvent<Item>,
  });
  return stored;
}
