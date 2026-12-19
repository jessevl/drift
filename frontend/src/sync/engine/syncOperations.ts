/**
 * @file syncOperations.ts
 * @description Executes one queued operation against the server: task and item creates and updates, document pushes,
 * and the structural operations (move, copy, promote, demote, trash, restore) whose answers are merged back.
 * Ported from planneer@a73f6b2:frontend/src/lib/syncEngine/syncOperations.ts
 *
 * The server decides the outcome of a structural operation
 * (names, paths, counters) and the device takes its answer, except for fields that later queued operations still push.
 * Used by: the queue processor.
 */
import { copyItems, createItem, demoteItem, fetchItem, moveItems, nestItems, promoteItem, restoreItem, trashItem, updateItem, type CreateItemInput, type UpdateItemInput } from '@/api/itemsApi';
import type { Item } from '@/items/types';
import * as taskRecordsApi from '@/api/taskRecordsApi';
import { devLog } from '@/lib/config';
import { docMergeOf, getCrdtFields } from '@/items/registry';
import { settleCopy } from './copyOutcomes';
import {
  deleteLocalItem,
  getLocalDoc,
  getLocalItem,
  getLocalTask,
  offlineDb,
  saveLocalDoc,
  type OfflineItem,
  type SyncOperation,
} from '../offlineDb';
import { isDocPending } from './docMerge';
import { syncDocument } from './docSync';
import type { SyncEventEmitter } from './events';
import { purgeTrashed } from './localOperations';
import { applyServerItem, noteOwnVersion } from './serverResult';
import { is404Error, isConflictError, isNotUniqueError, omitKeys, parseServerTime, runExclusive } from './utils';

/** What an operation can ask of the engine around it. */
export interface OperationContext {
  emitter: SyncEventEmitter;
  /** Asks for a full reload of the sync set, since the operation may have changed which folders belong to it. */
  requestRefresh: () => void;
}

// ============================================================================
// Tasks
// ============================================================================

const TASK_SYNC_KEYS = ['_syncStatus', '_hlc', '_fieldHLCs', '_base'] as const;

async function syncTask(op: SyncOperation): Promise<void> {
  const id = op.recordId;
  if (op.operation === 'delete') {
    try {
      await taskRecordsApi.deleteTask(id);
    } catch (err) {
      // Already gone from the server is the outcome we wanted.
      if (!is404Error(err)) throw err;
      devLog(`[SyncEngine] Task ${id} already deleted on the server`);
    }
    return;
  }

  const local = await getLocalTask(id);
  if (!local || local._syncStatus === 'deleted') return;
  const full = omitKeys(local, TASK_SYNC_KEYS);
  // The server refuses an update that names the workspace (the update rule: a record never changes workspace), so every PATCH leaves it, and the id, out.
  const patchable = omitKeys(full, ['workspace', 'id']);

  const create = async () => {
    try {
      noteOwnVersion(id, (await taskRecordsApi.createTask(full)).updated);
    } catch (err) {
      if (!isNotUniqueError(err)) throw err;
      // An earlier try reached the server but its answer was lost: the task is there, so this send brings it up to date instead of making a second copy.
      noteOwnVersion(id, (await taskRecordsApi.updateTask(id, patchable)).updated);
    }
  };

  if (op.operation === 'create') {
    await create();
    return;
  }

  // Only the fields this operation changed are sent, so another device's edit to a different field is not overwritten.
  const changes: Record<string, unknown> = {};
  for (const field of op.changedFields ?? []) {
    if (field in full) changes[field] = (full as unknown as Record<string, unknown>)[field];
  }
  try {
    noteOwnVersion(id, (await taskRecordsApi.updateTask(id, Object.keys(changes).length > 0 ? changes : patchable)).updated);
  } catch (err) {
    if (!is404Error(err)) throw err;
    await create();
  }
}

// ============================================================================
// Items
// ============================================================================

function parseDoc(doc: string | null | undefined): unknown {
  return doc ? (JSON.parse(doc) as unknown) : undefined;
}

/** After sending `sentDoc` along with the fields of a create or update: it is now what the server holds. */
async function recordDocSent(id: string, sentDoc: string, item: Item): Promise<void> {
  await runExclusive(async () => {
    const row = await getLocalDoc(id);
    if (row) await saveLocalDoc({ ...row, lastSyncedDoc: sentDoc, fetchedAt: parseServerTime(item.updated) });
  });
}

/**
 * The parent to create an item under. A page promoted on the device before it reached the server sits in a folder the
 * server will only make when the queued promote replays; it is created where the folder is and the promote moves it in.
 */
async function createParent(local: OfflineItem): Promise<string> {
  if (local.parent === '') return '';
  const promoting = await offlineDb.syncQueue
    .where('workspaceId')
    .equals(local.workspace)
    .filter((queued) => (queued.operation === 'promote' || queued.operation === 'nest') && queued.recordId === local.id && queued.data?.folderId === local.parent)
    .count();
  return promoting > 0 ? ((await getLocalItem(local.parent))?.parent ?? '') : local.parent;
}

async function pushCreate(op: SyncOperation, ctx: OperationContext): Promise<void> {
  const local = await getLocalItem(op.recordId);
  if (!local || local._syncStatus === 'deleted') return;
  const row = await getLocalDoc(local.id);

  const body: CreateItemInput = {
    id: local.id,
    workspace: local.workspace,
    parent: await createParent(local),
    name: local.name,
    type: local.type,
    order: local.order,
    icon: local.icon,
    color: local.color,
    cover: local.cover,
    tags: local.tags,
    viewSettings: local.viewSettings,
  };
  const sentDoc = row?.doc ?? null;
  if (sentDoc) body.doc = parseDoc(sentDoc);

  let created: Item;
  try {
    created = await createItem(body);
  } catch (err) {
    if (!isNotUniqueError(err)) throw err;
    // The create reached the server before and its answer was lost: update instead.
    created = await updateItem(local.id, omitKeys(body, ['id', 'workspace', 'type', 'parent']));
  }
  if (sentDoc) await recordDocSent(local.id, sentDoc, created);
  await applyServerItem(created, ctx.emitter, op.id);
  if (local.parent !== '') ctx.requestRefresh();
}

/** A rename that clashes with a name in the folder: keep the server's name and tell the user. */
async function keepServerName(op: SyncOperation, ctx: OperationContext): Promise<void> {
  const server = await fetchItem(op.recordId);
  if (server) await applyServerItem(server, ctx.emitter, op.id);
  ctx.emitter.emit({
    type: 'sync-error',
    data: { operation: op.operation, message: 'An item with that name already exists in the folder; the name was not changed.', recordId: op.recordId },
  });
}

/** The documents that travel as patches of their own (pages, whiteboards, bases) rather than with the item's fields. */
function isPatchedDoc(kind: ReturnType<typeof docMergeOf>): boolean {
  return kind === 'blocks' || kind === 'elements' || kind === 'keyed';
}

async function pushUpdate(op: SyncOperation, ctx: OperationContext): Promise<void> {
  const local = await getLocalItem(op.recordId);
  if (!local || local._syncStatus === 'deleted') return;
  const row = await getLocalDoc(local.id);
  const changed = op.changedFields ?? [];
  const docPending = row?.doc != null && (changed.includes('doc') || isDocPending(row));

  if (docPending && row && isPatchedDoc(docMergeOf(local.type))) {
    await syncDocument(local, row, { emitter: ctx.emitter, opId: op.id });
  }

  const pushable = getCrdtFields(local.type);
  const updates: Record<string, unknown> = {};
  const localRecord = local as unknown as Record<string, unknown>;
  for (const field of changed) {
    if (field !== 'doc' && pushable.includes(field)) updates[field] = localRecord[field];
  }
  let sentDoc: string | null = null;
  if (docMergeOf(local.type) === 'whole' && docPending && row?.doc) {
    sentDoc = row.doc;
    updates.doc = parseDoc(sentDoc);
  }
  if (Object.keys(updates).length === 0) return;

  let updated: Item;
  try {
    updated = await updateItem(local.id, updates as UpdateItemInput);
  } catch (err) {
    if (isConflictError(err)) {
      await keepServerName(op, ctx);
      return;
    }
    throw err;
  }
  if (sentDoc) await recordDocSent(local.id, sentDoc, updated);
  await applyServerItem(updated, ctx.emitter, op.id);
}

async function syncItemFields(op: SyncOperation, ctx: OperationContext): Promise<void> {
  try {
    await pushUpdate(op, ctx);
  } catch (err) {
    if (!is404Error(err)) throw err;
    // The item is not on the server (its create was lost or dropped): create it from the device's copy.
    devLog(`[SyncEngine] Item ${op.recordId} not found on the server, creating`);
    await pushCreate(op, ctx);
  }
}

function idsOf(op: SyncOperation): string[] {
  const ids = op.data?.ids;
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [op.recordId];
}

async function applyAll(items: Item[], op: SyncOperation, ctx: OperationContext): Promise<void> {
  for (const item of items) await applyServerItem(item, ctx.emitter, op.id);
  ctx.requestRefresh();
}

/**
 * Removes the temporary copies a queued copy showed (and the edits queued against them: the server's copies have other
 * ids) once the server has made the real ones.
 */
async function dropTemporaryCopies(op: SyncOperation, ctx: OperationContext): Promise<void> {
  const temps = Array.isArray(op.data?.tempIds) ? op.data.tempIds.filter((id): id is string => typeof id === 'string') : [];
  if (temps.length === 0) return;
  const gone = new Set(temps);
  await runExclusive(async () => {
    await offlineDb.syncQueue.where('workspaceId').equals(op.workspaceId).filter((queued) => queued.id !== op.id && gone.has(queued.recordId)).delete();
    for (const id of temps) {
      await deleteLocalItem(id);
      ctx.emitter.emit({ type: 'items-changed', data: { action: 'delete', recordId: id } });
    }
  });
}

/** Executes one queued operation. Throws on failure; the queue processor decides whether to retry. */
export async function syncOperation(op: SyncOperation, ctx: OperationContext): Promise<void> {
  if (op.collection === 'tasks') {
    await syncTask(op);
    return;
  }

  const target = typeof op.data?.target === 'string' ? op.data.target : 'root';
  switch (op.operation) {
    case 'create':
      await pushCreate(op, ctx);
      return;
    case 'update':
      await syncItemFields(op, ctx);
      return;
    case 'move':
      // `suffix` so a queued move never fails on a name that was taken while the device was offline.
      await applyAll(await moveItems(idsOf(op), target, 'suffix'), op, ctx);
      return;
    case 'copy': {
      // A large copy runs as a job: its roots arrive when it is done, and that is when Undo can trash them.
      let job: Promise<string[]> | undefined;
      const copies = await copyItems(idsOf(op), target, (roots) => (job = roots));
      await dropTemporaryCopies(op, ctx);
      await applyAll(copies, op, ctx);
      // Settled once the copies are stored: an Undo waiting for them trashes them on the device too.
      settleCopy(op.id, job ?? copies.map((copy) => copy.id));
      return;
    }
    case 'promote': {
      const { folder, index } = await promoteItem(op.recordId, 'suffix', typeof op.data?.folderId === 'string' ? op.data.folderId : undefined);
      await applyAll([folder, index], op, ctx);
      return;
    }
    case 'nest': {
      const folderId = typeof op.data?.folderId === 'string' ? op.data.folderId : '';
      await applyAll(await nestItems(op.recordId, idsOf(op), folderId, 'suffix'), op, ctx);
      return;
    }
    case 'demote': {
      const page = await demoteItem(op.recordId);
      await deleteLocalItem(op.recordId);
      ctx.emitter.emit({ type: 'items-changed', data: { action: 'delete', recordId: op.recordId } });
      await applyAll([page], op, ctx);
      return;
    }
    case 'restore':
      await applyAll([await restoreItem(op.recordId)], op, ctx);
      return;
    case 'trash':
      try {
        await trashItem(op.recordId);
      } catch (err) {
        if (!is404Error(err)) throw err;
      }
      await purgeTrashed(idsOf(op));
      return;
    case 'delete':
      return;
  }
}
