/**
 * @file itemMerge.ts
 * @description Pure merges of a server item or task into the device's copy: field-level last-writer-wins for the fields a
 * client writes, the server's value for everything it manages.
 * Based on planneer@a73f6b2:frontend/src/lib/syncEngine/dataLoader.ts (mergeServerData) and remoteHandlers.ts
 *
 * The server's field timestamps are not all "when the record was last saved". A field whose
 * server value equals the base the device last saw did not change there, so it gets the zero timestamp and cannot beat
 * a newer local edit. Without this, one device renaming an item would overwrite another device's pending color change
 * only because the rename saved the record later.
 * Used by: the data loader, remote handlers, queue operations.
 */
import type { Item } from '@/items/types';
import type { TaskRecord } from '@/api/taskRecordsApi';
import { getCrdtFields } from '@/items/registry';
import { deepEqual } from '../blockMerge';
import { createFieldHLCs, mergeRecords, TASK_CRDT_FIELDS, type HLCTimestamp } from '../crdt';
import type { OfflineItem, OfflineTask } from '../offlineDb';

/** A timestamp older than any edit. */
export const ZERO_HLC: HLCTimestamp = { ts: 0, counter: 0, node: '' };

/** The fields of an item that merge field by field: the ones a client writes, plus `parent`, which only a move changes. */
export function mergeFieldsOf(type: Item['type']): readonly string[] {
  return [...getCrdtFields(type), 'parent'];
}

/**
 * Timestamps for the fields of a server record: `serverHLC` for fields that changed against the base, the zero
 * timestamp for fields that did not. Without a base every field counts as changed.
 */
export function remoteFieldHLCs(
  server: Record<string, unknown>,
  base: Record<string, unknown> | undefined,
  fields: readonly string[],
  serverHLC: HLCTimestamp,
): Record<string, HLCTimestamp> {
  const result: Record<string, HLCTimestamp> = {};
  for (const field of fields) {
    if (!(field in server)) continue;
    result[field] = base && field in base && deepEqual(base[field], server[field]) ? ZERO_HLC : serverHLC;
  }
  return result;
}

/** The values of the tracked fields, to remember as the server's state. */
export function snapshotFields(record: Record<string, unknown>, fields: readonly string[]): Record<string, unknown> {
  const snapshot: Record<string, unknown> = {};
  for (const field of fields) {
    if (field in record) snapshot[field] = record[field];
  }
  return snapshot;
}

/** An item as the device stores a server item that has no local changes. */
export function syncedItem(server: Item, hlc: HLCTimestamp): OfflineItem {
  const fields = mergeFieldsOf(server.type);
  const record = server as unknown as Record<string, unknown>;
  return {
    ...server,
    _syncStatus: 'synced',
    _hlc: hlc,
    _fieldHLCs: createFieldHLCs(record, fields, hlc),
    _base: snapshotFields(record, fields),
  };
}

/**
 * The local record with only its pending fields stamped. A field is pending when its value differs from the base,
 * that is, when the server has not seen it yet; any other field takes the server's value.
 */
function withPendingStamps<T extends OfflineItem | OfflineTask>(local: T, fields: readonly string[], docPending: boolean): T {
  const record = local as unknown as Record<string, unknown>;
  const stamps: Record<string, HLCTimestamp> = {};
  for (const field of fields) {
    const stamp = local._fieldHLCs[field];
    if (!stamp) continue;
    const pending = field === 'doc' ? docPending : !local._base || !deepEqual(local._base[field], record[field]);
    if (pending) stamps[field] = stamp;
  }
  return { ...local, _fieldHLCs: stamps };
}

/**
 * Merges a server item into the device's copy. Without a local copy, or with an unchanged one, the server's wins.
 * With pending local changes the fields merge by HLC; everything the server manages comes from the server.
 * `docPending` says whether the item's document (a task list's `doc` field) has changes the server lacks.
 */
export function mergeServerItem(local: OfflineItem | undefined, server: Item, serverHLC: HLCTimestamp, docPending = false): OfflineItem {
  if (!local || local._syncStatus !== 'pending') return syncedItem(server, serverHLC);

  const fields = mergeFieldsOf(server.type);
  const record = server as unknown as Record<string, unknown>;
  const remote: OfflineItem = {
    ...server,
    _syncStatus: 'synced',
    _hlc: serverHLC,
    _fieldHLCs: remoteFieldHLCs(record, local._base, fields, serverHLC),
  };
  const { merged, hadLocalChanges } = mergeRecords<OfflineItem>(withPendingStamps(local, fields, docPending), remote, fields);

  const result: OfflineItem = { ...server, _syncStatus: hadLocalChanges ? 'pending' : 'synced', _hlc: merged._hlc, _fieldHLCs: merged._fieldHLCs };
  const resultRecord = result as unknown as Record<string, unknown>;
  const mergedRecord = merged as unknown as Record<string, unknown>;
  for (const field of fields) {
    if (field in mergedRecord) resultRecord[field] = mergedRecord[field];
  }
  result._base = snapshotFields(record, fields);
  return result;
}

/** A task as the device stores a server task that has no local changes. */
export function syncedTask(server: TaskRecord, hlc: HLCTimestamp): OfflineTask {
  const record = server as unknown as Record<string, unknown>;
  return {
    ...server,
    _syncStatus: 'synced',
    _hlc: hlc,
    _fieldHLCs: createFieldHLCs(record, TASK_CRDT_FIELDS, hlc),
    _base: snapshotFields(record, TASK_CRDT_FIELDS),
  };
}

/** Merges a server task into the device's copy; see `mergeServerItem`. */
export function mergeServerTask(local: OfflineTask | undefined, server: TaskRecord, serverHLC: HLCTimestamp): OfflineTask {
  if (!local || local._syncStatus !== 'pending') return syncedTask(server, serverHLC);

  const record = server as unknown as Record<string, unknown>;
  const remote: OfflineTask = {
    ...server,
    _syncStatus: 'synced',
    _hlc: serverHLC,
    _fieldHLCs: remoteFieldHLCs(record, local._base, TASK_CRDT_FIELDS, serverHLC),
  };
  const { merged, hadLocalChanges } = mergeRecords<OfflineTask>(withPendingStamps(local, TASK_CRDT_FIELDS, false), remote, TASK_CRDT_FIELDS);
  const result: OfflineTask = { ...server, _syncStatus: hadLocalChanges ? 'pending' : 'synced', _hlc: merged._hlc, _fieldHLCs: merged._fieldHLCs };
  const resultRecord = result as unknown as Record<string, unknown>;
  const mergedRecord = merged as unknown as Record<string, unknown>;
  for (const field of TASK_CRDT_FIELDS) {
    if (field in mergedRecord) resultRecord[field] = mergedRecord[field];
  }
  result._base = snapshotFields(record, TASK_CRDT_FIELDS);
  return result;
}
