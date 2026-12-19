/**
 * @file localOperations.ts
 * @description Records local changes: writes them to IndexedDB at once (so the UI is never waiting on the network) and
 * queues the operation that sends them to the server.
 * Ported from planneer@a73f6b2:frontend/src/lib/syncEngine/localOperations.ts
 *
 * Field edits are queued as `update` operations that push whatever is pending when they run. Structural operations
 * (move, copy, promote, demote, trash, restore) are queued as operations of their own and replayed in order.
 * Used by: the engine.
 */
import type { Item } from '@/items/types';
import type { TaskRecord } from '@/api/taskRecordsApi';
import { docMergeOf, getCrdtFields, splitExtension, withExtension } from '@/items/registry';
import { createFieldHLCs, tick, updateFieldHLCs, TASK_CRDT_FIELDS, type HLCTimestamp } from '../crdt';
import { extractChangedBlocks } from '../blockDiff';
import { ROOT_FOLDER } from './types';
import { runExclusive } from './utils';
import {
  deleteLocalItem,
  getLocalDescendantIds,
  getLocalItem,
  getLocalTask,
  markItemDeleted,
  markTaskDeleted,
  offlineDb,
  queueOperation,
  saveLocalTask,
  type OfflineDoc,
  type OfflineItem,
  type OfflineTask,
} from '../offlineDb';

/** What a caller passes to change an item: the identity plus the fields that change (all fields for a create). */
export type ItemInput = Pick<Item, 'id' | 'workspace'> & Partial<Item>;

export interface ItemChangeOptions {
  /** The fields that changed (defaults to the keys of the input). `doc` is passed separately. */
  changedFields?: string[];
  /** The new document as a JSON string. */
  doc?: string | null;
}

const NON_FIELD_KEYS = new Set(['id', 'workspace', 'doc']);

/** The fields the client may push (the record API rejects server-managed ones). */
function pushableFields(type: Item['type']): readonly string[] {
  return getCrdtFields(type);
}

function emptyDoc(id: string, workspace: string): OfflineDoc {
  return { id, workspace, doc: null, lastSyncedDoc: null, blockHLCs: {}, deletedBlocks: {}, fetchedAt: 0 };
}

/** Updates a page's block HLCs and tombstones for the blocks that differ between the old and new document. */
function stampBlocks(row: OfflineDoc, newDoc: string | null, hlc: HLCTimestamp): OfflineDoc {
  const changes = extractChangedBlocks(row.doc, newDoc);
  const blockHLCs = { ...row.blockHLCs };
  const deletedBlocks = { ...row.deletedBlocks };

  for (const blockId of Object.keys(changes.blocks)) blockHLCs[blockId] = hlc;
  for (const key of [...Object.keys(changes.tableRowChanges ?? {}), ...Object.keys(changes.tableMetaChanges ?? {})]) blockHLCs[key] = hlc;
  for (const key of [...changes.deleted, ...(changes.deletedTableRows ?? [])]) {
    deletedBlocks[key] = hlc;
    delete blockHLCs[key];
  }
  for (const blockId of Object.keys(changes.orderOnlyChanges)) blockHLCs[blockId] = hlc;
  return { ...row, doc: newDoc, blockHLCs, deletedBlocks };
}

/**
 * Records a created or updated item locally and queues the push. Returns the item as stored.
 * An update needs the item to be in the local sync set already.
 */
export function recordLocalItemChange(
  operation: 'create' | 'update',
  input: ItemInput,
  options: ItemChangeOptions = {},
): Promise<OfflineItem> {
  return runExclusive(() => recordItemChange(operation, input, options));
}

/** An update of an item the device no longer holds: the server confirmed a new empty folder, which leaves the sync set, after the caller looked. */
export class NotInSyncSetError extends Error {
  constructor(itemId: string) {
    super(`[SyncEngine] Item ${itemId} is not in the local sync set`);
    this.name = 'NotInSyncSetError';
  }
}

async function recordItemChange(
  operation: 'create' | 'update',
  input: ItemInput,
  options: ItemChangeOptions,
): Promise<OfflineItem> {
  const hlc = tick();
  const existing = await getLocalItem(input.id);
  if (operation === 'update' && !existing) {
    throw new NotInSyncSetError(input.id);
  }

  const type = existing?.type ?? input.type;
  if (!type) throw new Error('[SyncEngine] An item needs a type');
  const fields = pushableFields(type);

  const requested = options.changedFields ?? Object.keys(input).filter((k) => !NON_FIELD_KEYS.has(k));
  const changedFields = [...requested.filter((f) => f !== 'doc'), ...(options.doc !== undefined ? ['doc'] : [])];
  const stamped = changedFields.filter((f) => fields.includes(f));

  const stored = await offlineDb.transaction('rw', offlineDb.items, offlineDb.itemDocs, async () => {
    let item: OfflineItem;
    if (operation === 'create') {
      item = {
        ...(input as Item),
        _syncStatus: 'pending',
        _hlc: hlc,
        _fieldHLCs: { ...createFieldHLCs(input, fields, hlc), ...(options.doc !== undefined ? { doc: hlc } : {}) },
      };
    } else {
      const base = existing as OfflineItem;
      const updates: Record<string, unknown> = {};
      for (const field of requested) {
        if (!NON_FIELD_KEYS.has(field) && field in input) updates[field] = input[field as keyof Item];
      }
      item = {
        ...base,
        ...updates,
        updated: new Date().toISOString(),
        // An item the server refused stays "Not saved": Retry sends it again with these edits.
        _syncStatus: base._syncStatus === 'rejected' ? 'rejected' : 'pending',
        _hlc: hlc,
        _fieldHLCs: updateFieldHLCs(base._fieldHLCs, stamped, hlc),
      };
    }
    await offlineDb.items.put(item);

    if (options.doc !== undefined) {
      const row = (await offlineDb.itemDocs.get(input.id)) ?? emptyDoc(input.id, input.workspace);
      const next = docMergeOf(type) === 'blocks' ? stampBlocks(row, options.doc, hlc) : { ...row, doc: options.doc };
      await offlineDb.itemDocs.put(next);
    }
    return item;
  });

  if (stored._syncStatus === 'rejected') return stored;
  await queueOperation({
    collection: 'items',
    operation,
    recordId: input.id,
    workspaceId: input.workspace,
    changedFields,
    hlc,
  });
  return stored;
}

/** The ancestor path of an item placed in `target` ('' or `root` for the workspace root). */
export async function pathUnder(target: string): Promise<string> {
  if (target === '' || target === ROOT_FOLDER) return '/';
  const folder = await getLocalItem(target);
  return folder ? `${folder.path}${target}/` : `/${target}/`;
}

/** Moves items locally and queues one move for the server. The server's answer (names, paths) is merged back later. */
export function recordLocalMove(workspaceId: string, ids: string[], target: string): Promise<void> {
  return runExclusive(() => recordMove(workspaceId, ids, target));
}

async function recordMove(workspaceId: string, ids: string[], target: string): Promise<void> {
  const hlc = tick();
  await applyMove(workspaceId, ids, target, hlc);
  await queueOperation({
    collection: 'items',
    operation: 'move',
    recordId: ids[0] ?? '',
    workspaceId,
    data: { ids, target },
    hlc,
  });
}

/** The local effect of a move, without queueing it. */
async function applyMove(workspaceId: string, ids: string[], target: string, hlc: HLCTimestamp): Promise<void> {
  const parent = target === ROOT_FOLDER ? '' : target;
  const newBase = await pathUnder(target);

  await offlineDb.transaction('rw', offlineDb.items, async () => {
    for (const id of ids) {
      const item = await offlineDb.items.get(id);
      if (!item) continue;
      const oldPrefix = `${item.path}${id}/`;
      const newPrefix = `${newBase}${id}/`;
      await offlineDb.items.put({
        ...item,
        parent,
        path: newBase,
        _syncStatus: item._syncStatus === 'deleted' ? 'deleted' : 'pending',
        _hlc: hlc,
        _fieldHLCs: updateFieldHLCs(item._fieldHLCs, ['parent'], hlc),
      });
      await rewriteDescendantPaths(workspaceId, oldPrefix, newPrefix);
    }
  });
}

/** Replaces `oldPrefix` with `newPrefix` in the paths of the local items below a moved folder. */
export async function rewriteDescendantPaths(workspaceId: string, oldPrefix: string, newPrefix: string): Promise<void> {
  if (oldPrefix === newPrefix) return;
  const below = await offlineDb.items
    .where('workspace')
    .equals(workspaceId)
    .filter((i) => i.path.startsWith(oldPrefix))
    .toArray();
  for (const item of below) {
    await offlineDb.items.update(item.id, { path: newPrefix + item.path.slice(oldPrefix.length) });
  }
}

/**
 * Turns a page into a page folder locally and queues the promote. The folder gets the id the caller chose and is sent
 * to the server with the operation, so items can be created inside it while offline: their creates replay after the
 * promote. The page moves into the folder as its index, named like the folder; the server's answer settles names and paths.
 */
export function recordLocalPromote(workspaceId: string, pageId: string, folderId: string): Promise<void> {
  return runExclusive(() => recordPromote(workspaceId, pageId, folderId));
}

async function recordPromote(workspaceId: string, pageId: string, folderId: string): Promise<void> {
  const hlc = tick();
  await applyPromote(pageId, folderId, hlc);
  await queueOperation({ collection: 'items', operation: 'promote', recordId: pageId, workspaceId, data: { ids: [pageId], folderId }, hlc });
}

/**
 * Drops pages onto a page locally and queues ONE `nest` for the server, which promotes the page (when it is not a page
 * folder yet, under `folderId`) and moves the pages into its folder in one transaction.
 */
export function recordLocalNest(workspaceId: string, pageId: string, ids: string[], folderId: string): Promise<void> {
  return runExclusive(async () => {
    const hlc = tick();
    const page = await getLocalItem(pageId);
    if (!page) throw new Error(`[SyncEngine] Page ${pageId} is not in the local sync set`);
    const parent = page.parent ? await getLocalItem(page.parent) : undefined;
    const existing = parent && parent.index === pageId ? parent.id : '';
    const target = existing || folderId;
    if (!existing) await applyPromote(pageId, folderId, hlc);
    await applyMove(workspaceId, ids, target, hlc);
    await queueOperation({ collection: 'items', operation: 'nest', recordId: pageId, workspaceId, data: { ids, folderId: target }, hlc });
  });
}

/** The local effect of a promote, without queueing it. */
async function applyPromote(pageId: string, folderId: string, hlc: HLCTimestamp): Promise<void> {
  const page = await getLocalItem(pageId);
  if (!page) throw new Error(`[SyncEngine] Page ${pageId} is not in the local sync set`);

  const folderName = splitExtension(page.name, 'page').base;
  const folder: OfflineItem = {
    ...page,
    id: folderId,
    type: 'folder',
    name: folderName,
    index: pageId,
    nativeCount: 1,
    lazyCount: 0,
    childCount: 0,
    mime: '',
    excerpt: '',
    icon: '',
    color: '',
    tags: null,
    cover: null,
    order: 0,
    viewSettings: null,
    // The server owns the folder from here on; nothing of it is pushed except through the promote.
    _syncStatus: 'synced',
    _hlc: hlc,
    _fieldHLCs: createFieldHLCs({}, getCrdtFields('folder'), hlc),
    _base: undefined,
  };
  const folderPath = `${page.path}${folderId}/`;

  await offlineDb.transaction('rw', offlineDb.items, async () => {
    await offlineDb.items.put(folder);
    await offlineDb.items.put({
      ...page,
      parent: folderId,
      path: folderPath,
      name: withExtension(folderName, 'page'),
      _syncStatus: 'pending',
      _hlc: hlc,
      _fieldHLCs: updateFieldHLCs(page._fieldHLCs, ['parent', 'name'], hlc),
    });
  });
}

/** Trashes an item locally (it and everything below it disappear from the device) and queues the trash. */
export function recordLocalTrash(workspaceId: string, id: string): Promise<string[]> {
  return runExclusive(() => recordTrash(workspaceId, id));
}

async function recordTrash(workspaceId: string, id: string): Promise<string[]> {
  const hlc = tick();
  const descendants = await getLocalDescendantIds(workspaceId, id);
  const ids = [id, ...descendants];
  for (const itemId of ids) await markItemDeleted(itemId, hlc);

  await queueOperation({ collection: 'items', operation: 'trash', recordId: id, workspaceId, data: { ids }, hlc });
  return ids;
}

/** Removes the items a trash took with it, once the server has confirmed. Items a later restore brought back stay. */
export async function purgeTrashed(ids: readonly string[]): Promise<void> {
  for (const id of ids) {
    if ((await getLocalItem(id))?._syncStatus === 'deleted') await deleteLocalItem(id);
  }
}

// ============================================================================
// Tasks
// ============================================================================

/** A task change: whole for a create or delete; for an update only the changed fields, merged onto the stored task inside the exclusive section. */
export type TaskChange = Pick<TaskRecord, 'id' | 'workspace'> & Partial<TaskRecord>;

/** Records a created, updated or deleted task locally and queues the push. */
export function recordLocalTaskChange(
  operation: 'create' | 'update' | 'delete',
  task: TaskChange,
  changedFields?: string[],
): Promise<OfflineTask> {
  return runExclusive(() => recordTaskChange(operation, task, changedFields));
}

async function recordTaskChange(
  operation: 'create' | 'update' | 'delete',
  task: TaskChange,
  changedFields?: string[],
): Promise<OfflineTask> {
  const hlc = tick();
  const existing = await getLocalTask(task.id);
  if (operation === 'update' && !existing) throw new Error(`Task ${task.id} is not in the local sync set`);
  // A create and a delete carry the whole task, an update (checked above) has the stored one underneath.
  const whole = { ...(existing ?? {}), ...task } as TaskRecord;
  const offlineTask: OfflineTask = {
    ...whole,
    _syncStatus: operation === 'delete' ? 'deleted' : 'pending',
    _hlc: hlc,
    _fieldHLCs:
      operation === 'create'
        ? createFieldHLCs(task as Record<string, unknown>, TASK_CRDT_FIELDS, hlc)
        : updateFieldHLCs(existing?._fieldHLCs ?? {}, changedFields ?? [], hlc),
  };

  if (operation === 'delete') await markTaskDeleted(task.id, hlc);
  else await saveLocalTask(offlineTask);

  await queueOperation({
    collection: 'tasks',
    operation,
    recordId: task.id,
    workspaceId: task.workspace,
    changedFields,
    hlc,
  });
  return offlineTask;
}
