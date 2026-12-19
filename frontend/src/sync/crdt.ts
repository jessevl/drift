/**
 * @file crdt.ts
 * @description Field-level last-writer-wins merging for the offline sync engine, and this device's hybrid logical clock. The clock, its order and its wire form are Frameer's (`@frameer/lib/hlc`), re-exported here so the sync code keeps importing `../crdt`.
 * Ported from planneer@a73f6b2:frontend/src/lib/crdt.ts
 *
 * A type's item fields come from the
 * type registry (`getCrdtFields`), and only the task record list lives here. Block-level document merging is in
 * `blockMerge.ts`.
 * Used by: the sync engine, the offline database, the adapter.
 */
import { deviceClock, isHLCGreater, maxHLC, type HLCTimestamp } from '@frameer/lib/hlc';

export { compareHLC, deserializeHLC, HybridLogicalClock, isHLCGreater, maxHLC, serializeHLC, type HLCTimestamp } from '@frameer/lib/hlc';

/** Per-field timestamps that field-level last-writer-wins merging compares. */
export interface CRDTMetadata {
  /** Record-level HLC (max of all field HLCs) */
  _hlc: HLCTimestamp;
  /** Per-field HLC timestamps */
  _fieldHLCs: Record<string, HLCTimestamp>;
}

/** Sync status of a record in IndexedDB. `rejected` is an item the server refused to create; it stays on the device as "Not saved". */
export type SyncStatus = 'synced' | 'pending' | 'conflict' | 'deleted' | 'rejected';

/** localStorage key of this device's node id. */
export const NODE_ID_STORAGE_KEY = 'drift_node_id';

/**
 * Task record fields tracked with CRDT timestamps. `list` is the `.dtasks` item the task belongs to.
 */
export const TASK_CRDT_FIELDS = [
  'title',
  'description',
  'dueDate',
  'dueTime',
  'durationMinutes',
  'priority',
  'list',
  'sectionId',
  'completed',
  'completedAt',
  'subtasks',
  'recurrence',
  'copySubtasksOnRecur',
  'order',
  'assignee',
  'tag',
  'linkedItems',
] as const;

/** Creates HLCs for the listed fields that exist in `data`. */
export function createFieldHLCs(
  data: Record<string, unknown>,
  fields: readonly string[],
  hlc: HLCTimestamp,
): Record<string, HLCTimestamp> {
  const fieldHLCs: Record<string, HLCTimestamp> = {};
  for (const field of fields) {
    if (field in data) fieldHLCs[field] = hlc;
  }
  return fieldHLCs;
}

/** Returns a copy of the field HLCs with the changed fields stamped. */
export function updateFieldHLCs(
  currentHLCs: Record<string, HLCTimestamp>,
  changedFields: readonly string[],
  hlc: HLCTimestamp,
): Record<string, HLCTimestamp> {
  const updated = { ...currentHLCs };
  for (const field of changedFields) updated[field] = hlc;
  return updated;
}

/**
 * Merges two records with field-level last-writer-wins. Returns the merged record and whether any local field
 * won (the record then still has changes to push). Fields outside `fields` keep the local value.
 */
export function mergeRecords<T extends CRDTMetadata>(
  local: T,
  remote: T,
  fields: readonly string[],
): { merged: T; hadLocalChanges: boolean } {
  const merged = { ...local, _fieldHLCs: { ...local._fieldHLCs } } as T;
  let hadLocalChanges = false;

  for (const field of fields) {
    const localHLC = local._fieldHLCs[field];
    const remoteHLC = remote._fieldHLCs?.[field];

    if (!remoteHLC) {
      // Only the local record knows this field.
      if (localHLC) hadLocalChanges = true;
      continue;
    }

    if (!localHLC || isHLCGreater(remoteHLC, localHLC)) {
      (merged as Record<string, unknown>)[field] = (remote as Record<string, unknown>)[field];
      merged._fieldHLCs[field] = remoteHLC;
    } else if (isHLCGreater(localHLC, remoteHLC)) {
      hadLocalChanges = true;
    }
    // Equal HLCs keep the local value.
  }

  merged._hlc = maxHLC(local._hlc, remote._hlc);
  return { merged, hadLocalChanges };
}

/** The clock of this device, created on first use; its node id is kept under `drift_node_id`. */
const clock = deviceClock(NODE_ID_STORAGE_KEY);
export const getHLC = clock.get;
/** A new timestamp for a local change. */
export const tick = clock.tick;
/** Folds a remote timestamp into this device's clock. */
export const receive = clock.receive;
