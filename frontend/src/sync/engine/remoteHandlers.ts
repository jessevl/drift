/**
 * @file remoteHandlers.ts
 * @description Merges changes other devices made (realtime events of items and tasks) into IndexedDB.
 * Ported from planneer@a73f6b2:frontend/src/lib/syncEngine/remoteHandlers.ts
 *
 * Realtime messages carry no documents. A page patch announces which blocks changed and the handler fetches them; any
 * other change to an item whose document is cached makes the handler fetch the document again and merge it.
 * Used by: the realtime manager.
 */
import { fetchBlocks, fetchItemDoc, type ItemEvent } from '@/api/itemsApi';
import type { Item } from '@/items/types';
import type { TaskRecord } from '@/api/taskRecordsApi';
import { docMergeOf, inSyncSet } from '@/items/registry';
import { devLog } from '@/lib/config';
import { parseGranularKey } from '../blockDiff';
import { deepEqual, parseBlocksMap } from '../blockMerge';
import { isHLCGreater, receive, type HLCTimestamp } from '../crdt';
import {
  deleteLocalItem,
  getLocalDoc,
  getLocalItem,
  getLocalTask,
  offlineDb,
  saveLocalDoc,
  saveLocalItem,
  saveLocalTask,
  type OfflineDoc,
  type OfflineItem,
  type OfflineTask,
} from '../offlineDb';
import { isDocPending, mergeServerDoc } from './docMerge';
import { mergeServerItem, mergeServerTask } from './itemMerge';
import { noteMergedVersion } from './serverResult';
import { parseBlocks, parseServerTime, reconstructContent, runExclusive } from './utils';

/**
 * The timestamp of a change that just arrived: the server's save time, so the later of a remote and a local edit wins
 * wherever it happened. The device's clock also moves past it.
 */
function remoteStamp(updated: string | undefined): HLCTimestamp {
  const stamp: HLCTimestamp = { ts: parseServerTime(updated) || Date.now(), counter: 0, node: 'server' };
  receive(stamp);
  return stamp;
}

/** Merges a task change from realtime. Returns the task as stored, or null when it was deleted. */
export async function handleRemoteTaskChange(action: 'create' | 'update' | 'delete', remote: TaskRecord): Promise<OfflineTask | null> {
  const hlc = remoteStamp(remote.updated);
  if (action === 'delete') {
    return runExclusive(async () => {
      const local = await getLocalTask(remote.id);
      // The echo of our own delete can arrive after Undo made the task again (same id, create still queued): the task the person just brought back stays.
      if (local && local._syncStatus === 'pending') return local;
      await offlineDb.tasks.delete(remote.id);
      return null;
    });
  }
  return runExclusive(async () => {
    const merged = mergeServerTask(await getLocalTask(remote.id), remote, hlc);
    await saveLocalTask(merged);
    noteMergedVersion(remote.id, remote.updated);
    return merged;
  });
}

export interface RemoteItemResult {
  /** The item as stored; null when it was removed or is not part of the sync set. */
  item: OfflineItem | null;
  /** True when the item's document changed on the device. */
  docChanged: boolean;
}

/** Whether the realtime message describes a block patch of a page. */
function hasBlockPatch(event: ItemEvent): boolean {
  return (
    (event.changedBlockIds?.length ?? 0) > 0 ||
    (event.deletedBlocks?.length ?? 0) > 0 ||
    Object.keys(event.blockOrders ?? {}).length > 0
  );
}

/**
 * What a block patch asks of the device: blocks to fetch and blocks to drop. Table rows and table props are addressed
 * through their table block, which is fetched whole.
 */
function planBlockPatch(event: ItemEvent): { fetchIds: string[]; removeIds: string[] } {
  const fetchIds = new Set<string>();
  const removeIds = new Set<string>();
  for (const key of event.changedBlockIds ?? []) fetchIds.add(parseGranularKey(key)?.tableId ?? key);
  for (const key of event.deletedBlocks ?? []) {
    const granular = parseGranularKey(key);
    if (granular) fetchIds.add(granular.tableId);
    else removeIds.add(key);
  }
  return { fetchIds: [...fetchIds], removeIds: [...removeIds] };
}

/**
 * Applies a page patch announced by another device. Blocks with local changes the server has not seen keep the local
 * version (they are pushed next); every other block takes the server's.
 */
async function applyBlockPatch(item: Item, event: ItemEvent, hlc: HLCTimestamp): Promise<boolean> {
  const { fetchIds, removeIds } = planBlockPatch(event);
  const fetched = fetchIds.length > 0 ? await fetchBlocks(item.id, fetchIds) : {};

  return runExclusive(async () => {
    const row = await getLocalDoc(item.id);
    if (!row || row.doc === null) return false;

    const blocks = parseBlocks(row.doc);
    const base = parseBlocksMap(row.lastSyncedDoc);
    const blockHLCs = { ...row.blockHLCs };
    const pending = new Set(Object.keys(blocks).filter((id) => !deepEqual(blocks[id], base[id])));

    // A block with local changes the server has not seen is a conflict: the later edit wins.
    const localWins = (id: string) => pending.has(id) && !(blockHLCs[id] && isHLCGreater(hlc, blockHLCs[id]));

    for (const id of fetchIds) {
      if (localWins(id)) {
        devLog(`[SyncEngine] Block ${id} has newer local changes - local wins, will re-sync`);
      } else if (id in fetched) {
        blocks[id] = fetched[id];
        base[id] = fetched[id];
        blockHLCs[id] = hlc;
      } else {
        // The server no longer has the block.
        delete blocks[id];
        delete base[id];
        delete blockHLCs[id];
      }
    }
    for (const id of removeIds) {
      if (localWins(id)) continue;
      delete blocks[id];
      delete base[id];
      delete blockHLCs[id];
    }
    for (const [id, order] of Object.entries(event.blockOrders ?? {})) {
      if (localWins(id)) continue;
      for (const target of [blocks, base]) {
        const block = target[id] as { meta?: { order?: number } } | undefined;
        if (block) block.meta = { ...block.meta, order };
      }
      blockHLCs[id] = hlc;
    }

    const doc = JSON.stringify(reconstructContent(blocks));
    // A document that was only ever built from patches stays "never fully fetched" (0), so opening it loads it in full.
    const fetchedAt = row.fetchedAt ? parseServerTime(item.updated) : 0;
    await saveLocalDoc({ ...row, doc, lastSyncedDoc: JSON.stringify(reconstructContent(base)), blockHLCs, fetchedAt });
    // Announced even when the stored document did not change: another tab of this browser shares the database and may
    // have stored the same patch first, while this tab's editor still shows the old text. The editor compares the
    // document with what it shows, so an announcement that changes nothing costs nothing.
    return true;
  });
}

/** Fetches the document again and merges it, for a change to a cached document that came without block information. */
async function refetchDoc(item: Item, row: OfflineDoc, localDocHLC: HLCTimestamp | undefined, hlc: HLCTimestamp): Promise<boolean> {
  const full = await fetchItemDoc(item.id);
  if (!full) return false;
  return runExclusive(async () => {
    const current = (await getLocalDoc(item.id)) ?? row;
    const merge = mergeServerDoc({
      type: item.type,
      id: item.id,
      workspace: item.workspace,
      row: current,
      serverDoc: full.doc,
      serverUpdated: full.item.updated,
      hlc,
      fetchedAt: parseServerTime(full.item.updated),
      localDocHLC,
    });
    await saveLocalDoc(merge.row);
    return merge.row.doc !== current.doc;
  });
}

/** Merges an item change from realtime. */
export async function handleRemoteItemChange(event: ItemEvent): Promise<RemoteItemResult> {
  const remote = event.item;
  const hlc = remoteStamp(remote.updated);

  if (event.action === 'delete' || remote.deleted !== '' || !inSyncSet(remote)) {
    await deleteLocalItem(remote.id);
    return { item: null, docChanged: false };
  }

  const stored = await runExclusive(async () => {
    const local = await getLocalItem(remote.id);
    if (local?._syncStatus === 'deleted') return null; // being trashed here; the queue settles it
    const row = await getLocalDoc(remote.id);
    const merged = mergeServerItem(local, remote, hlc, docMergeOf(remote.type) === 'whole' && isDocPending(row));
    await saveLocalItem(merged);
    noteMergedVersion(remote.id, remote.updated);
    return merged;
  });
  if (!stored) return { item: null, docChanged: false };

  // A row without a document is an item that was opened empty (a new page or board); it still has to hear about the first edit.
  const row = await getLocalDoc(remote.id);
  if (!row || docMergeOf(stored.type) === null) return { item: stored, docChanged: false };

  let docChanged = false;
  if (docMergeOf(stored.type) === 'blocks' && hasBlockPatch(event) && row.doc !== null) {
    docChanged = await applyBlockPatch(remote, event, hlc);
  } else if (parseServerTime(remote.updated) > row.fetchedAt) {
    docChanged = await refetchDoc(remote, row, stored._fieldHLCs.doc, hlc);
  }
  return { item: stored, docChanged };
}
