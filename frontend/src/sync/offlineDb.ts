/**
 * @file offlineDb.ts
 * @description IndexedDB storage (Dexie) for offline-first operation: synced items and their documents, tasks, the
 * queue of local operations, the clock state, sync bookkeeping, and the queue of assets waiting to upload.
 * Based on planneer@a73f6b2:frontend/src/lib/offlineDb.ts
 *
 * The database is `drift-offline`. Documents live in their own
 * table so listings of items never load them.
 * Used by: the sync engine, the upload queue, the sync store.
 */
import Dexie, { type Table } from 'dexie';
import type { Item } from '@/items/types';
import type { TaskRecord } from '@/api/taskRecordsApi';
import type { RowOp } from '@/api/baseRowsApi';
import type { BaseRow } from '@/items/bases/types';
import type { HLCTimestamp, SyncStatus } from './crdt';
import { RETRY } from '@/lib/config';

/** Sync metadata added to every record kept offline. */
export interface SyncMetadata {
  _syncStatus: SyncStatus;
  /** Record-level HLC */
  _hlc: HLCTimestamp;
  /** Per-field HLCs for field-level merging */
  _fieldHLCs: Record<string, HLCTimestamp>;
  /**
   * The tracked fields as the server last had them. A server value equal to its base did not change there, so it
   * must not override a newer local edit of the same field just because the record as a whole was saved later.
   */
  _base?: Record<string, unknown>;
  /** Why the server refused to create the item (status `rejected`). */
  _rejection?: string;
}

/** An item in IndexedDB. Its document is stored separately, in `itemDocs`. */
export interface OfflineItem extends Item, SyncMetadata {}

/** A task in IndexedDB. */
export interface OfflineTask extends TaskRecord, SyncMetadata {}

/**
 * The document of an item, loaded on demand. Page documents carry the block-level CRDT state; the others only use
 * `doc` and `lastSyncedDoc`.
 */
export interface OfflineDoc {
  id: string;
  workspace: string;
  /** The document as a JSON string, or null when the item has none yet. */
  doc: string | null;
  /** The document as of the last successful sync, for diffing into a patch. */
  lastSyncedDoc: string | null;
  /** Per-block HLCs of a page */
  blockHLCs: Record<string, HLCTimestamp>;
  /** Tombstones of deleted blocks */
  deletedBlocks: Record<string, HLCTimestamp>;
  /** When the document was last fetched in full (ms); 0 when it was only built from patches */
  fetchedAt: number;
}

/**
 * A base row on the device. `_pending` marks a row with local changes the server has not confirmed; `_seen` is when a
 * windowed base last fetched it, for evicting the least recently used rows.
 */
export interface OfflineBaseRow extends BaseRow {
  _pending?: boolean;
  _seen?: number;
}

/** A row operation waiting for the server, in the order it was made. */
export interface QueuedRowOp {
  id: string;
  base: string;
  workspace: string;
  op: RowOp;
  createdAt: number;
  attempts: number;
  lastError?: string;
  retryAfter?: number;
}

/** What this device holds of one base: whether it has every row, and where the changed-since window stands. */
export interface BaseSyncState {
  base: string;
  workspace: string;
  /** True once every row of the base is on the device (bases up to 5,000 rows). */
  complete: boolean;
  /** `[updated, id]` of the last row of the changed-since window, or null before the first sync. */
  cursor: [string, string] | null;
  lastSyncAt: number;
}

export type SyncCollection = 'items' | 'tasks';

/**
 * What a queued operation does. Tasks use create, update and delete. Items use create and update (fields and
 * document), and the structural operations, which replay in order and take the server's answer as the truth.
 */
export type OperationType = 'create' | 'update' | 'delete' | 'move' | 'copy' | 'promote' | 'nest' | 'demote' | 'trash' | 'restore';

/** A queued operation. */
export interface SyncOperation {
  id: string;
  collection: SyncCollection;
  operation: OperationType;
  /** The affected record; for move and copy the first of `data.ids` */
  recordId: string;
  workspaceId: string;
  /** Parameters of a structural operation (`ids`, `target`) */
  data?: Record<string, unknown>;
  /** Changed fields of an update */
  changedFields?: string[];
  hlc: HLCTimestamp;
  createdAt: number;
  attempts: number;
  lastError?: string;
  /** Next retry time (exponential backoff) */
  retryAfter?: number;
}

/** The persisted clock state. */
export interface HLCState {
  /** Always 'hlc' */
  id: 'hlc';
  ts: number;
  counter: number;
  nodeId: string;
}

/** When a collection last synced, per workspace. */
export interface SyncMeta {
  /** `collection:workspaceId` */
  id: string;
  lastSyncAt: number;
  /** Server timestamp of the last sync, for delta syncs */
  lastServerTimestamp?: string;
}

/** An inline asset waiting to upload. `id` is `workspace:sha`. */
export interface QueuedAsset {
  kind?: 'asset';
  id: string;
  workspace: string;
  sha: string;
  mime: string;
  name: string;
  size: number;
  bytes: ArrayBuffer;
  createdAt: number;
  attempts: number;
  lastError?: string;
  retryAfter?: number;
}

/**
 * A drive file waiting to upload. The row is written as soon as the file is picked and its bytes follow, so a reload in
 * between still knows which files were on their way. Unlike assets these are
 * not deduplicated by content: the same bytes can wait for two names. `id` is `file:<task id>`; the `File` keeps its name
 * and modification time, which tus uses to recognize an interrupted upload.
 */
export interface QueuedFile {
  kind: 'file';
  id: string;
  workspace: string;
  /** Always '' (the `sha` index is shared with assets, which look themselves up by it). */
  sha: '';
  mime: string;
  name: string;
  size: number;
  /** The file's modified time, to recognise it when it is picked again. */
  modified?: number;
  /** Absent until the bytes are copied to the device, and for files too big to copy. */
  file?: File;
  /** The tab that uploads it. */
  owner?: string;
  /** The folder the pick goes into ('' is the root) and the relative folder path inside it ('' for a plain file). */
  parent: string;
  dir: string;
  conflict: 'suffix' | 'replace' | 'skip' | 'ask';
  createdAt: number;
  attempts: number;
  lastError?: string;
  retryAfter?: number;
}

/** What the upload queue holds. */
export type QueuedUpload = QueuedAsset | QueuedFile;

/** A cached folder listing. */
interface DriveListing {
  folderId: string;
  sort: string;
}

class DriftOfflineDB extends Dexie {
  items!: Table<OfflineItem, string>;
  itemDocs!: Table<OfflineDoc, string>;
  tasks!: Table<OfflineTask, string>;
  syncQueue!: Table<SyncOperation, string>;
  hlcState!: Table<HLCState, string>;
  syncMeta!: Table<SyncMeta, string>;
  uploadQueue!: Table<QueuedUpload, string>;
  driveListings!: Table<DriveListing, [string, string]>;
  baseRows!: Table<OfflineBaseRow, string>;
  baseQueue!: Table<QueuedRowOp, string>;
  baseSync!: Table<BaseSyncState, string>;

  constructor() {
    super('drift-offline');
    this.version(1).stores({
      items: 'id, workspace, parent, type, deleted, updated, _syncStatus',
      itemDocs: 'id',
      tasks: 'id, workspace, list, completed, dueDate, _syncStatus',
      syncQueue: 'id, collection, createdAt, retryAfter, workspaceId, recordId',
      hlcState: 'id',
      syncMeta: 'id',
      uploadQueue: 'id, workspace, sha, createdAt',
      driveListings: '[folderId+sort], folderId',
    });
    // Bases: rows of every base on the device, the row operations waiting to upload, and the sync state per base.
    this.version(2).stores({
      baseRows: 'id, base, workspace, [base+order], [base+updated], [base+_seen]',
      baseQueue: 'id, base, workspace, createdAt',
      baseSync: 'base, workspace',
    });
    // The row queue in replay order per base: the last operation (which a new one may fold into) is one index step away
    // instead of a read and sort of the whole queue.
    this.version(3).stores({
      baseQueue: 'id, base, workspace, createdAt, [base+createdAt]',
    });
  }
}

/** The database of this browser. */
export const offlineDb = new DriftOfflineDB();

// ============================================================================
// Operation queue
// ============================================================================

let lastOpTime = 0;

/** A strictly increasing time, so operations queued in the same millisecond still replay in order. */
export function nextOpTime(): number {
  lastOpTime = Math.max(Date.now(), lastOpTime + 1);
  return lastOpTime;
}

function generateOpId(): string {
  return `op_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * The operations of a workspace that are due, oldest first. The list ends at the first operation that is waiting out a
 * retry delay: operations replay in order, so none may overtake it.
 */
export async function getPendingOperations(workspaceId: string): Promise<SyncOperation[]> {
  const now = Date.now();
  const all = await offlineDb.syncQueue.where('workspaceId').equals(workspaceId).sortBy('createdAt');
  const blocked = all.findIndex((op) => op.retryAfter !== undefined && op.retryAfter > now);
  return blocked === -1 ? all : all.slice(0, blocked);
}

/** How many operations wait in the queue (for one workspace, or all). */
export async function getPendingCount(workspaceId?: string): Promise<number> {
  if (workspaceId) return offlineDb.syncQueue.where('workspaceId').equals(workspaceId).count();
  return offlineDb.syncQueue.count();
}

/** Adds an operation to the queue and returns its id. `createdAt` and `attempts` are set here. */
export async function queueOperation(op: Omit<SyncOperation, 'id' | 'createdAt' | 'attempts'>): Promise<string> {
  const id = generateOpId();
  await offlineDb.syncQueue.add({ ...op, id, createdAt: nextOpTime(), attempts: 0 });
  return id;
}

export async function dequeueOperation(opId: string): Promise<void> {
  await offlineDb.syncQueue.delete(opId);
}

/** Records a failed attempt and schedules the retry with exponential backoff. */
export async function markOperationFailed(opId: string, error: string): Promise<void> {
  const op = await offlineDb.syncQueue.get(opId);
  if (!op) return;
  const backoffMs = Math.min(RETRY.INITIAL_DELAY_MS * Math.pow(RETRY.BACKOFF_FACTOR, op.attempts), RETRY.SYNC_QUEUE_MAX_BACKOFF_MS);
  await offlineDb.syncQueue.update(opId, { attempts: op.attempts + 1, lastError: error, retryAfter: Date.now() + backoffMs });
}

// ============================================================================
// Items and documents
// ============================================================================

/** Items of a workspace in the local sync set, except those marked deleted. */
export async function getLocalItems(workspaceId: string): Promise<OfflineItem[]> {
  return offlineDb.items.where('workspace').equals(workspaceId).filter((i) => i._syncStatus !== 'deleted').toArray();
}

export async function getLocalItem(id: string): Promise<OfflineItem | undefined> {
  return offlineDb.items.get(id);
}

export async function saveLocalItem(item: OfflineItem): Promise<void> {
  await offlineDb.items.put(item);
}

export async function getLocalDoc(id: string): Promise<OfflineDoc | undefined> {
  return offlineDb.itemDocs.get(id);
}

export async function saveLocalDoc(doc: OfflineDoc): Promise<void> {
  await offlineDb.itemDocs.put(doc);
}

/** Removes an item and its document from the device. */
export async function deleteLocalItem(id: string): Promise<void> {
  await offlineDb.transaction('rw', offlineDb.items, offlineDb.itemDocs, async () => {
    await offlineDb.items.delete(id);
    await offlineDb.itemDocs.delete(id);
  });
}

/** Marks an item as deleted locally; the queue purges it once the server has trashed it. */
export async function markItemDeleted(id: string, hlc: HLCTimestamp): Promise<void> {
  await offlineDb.items.update(id, { _syncStatus: 'deleted', _hlc: hlc });
}

/** Ids of the items below a folder, by the ancestor path the server maintains. */
export async function getLocalDescendantIds(workspaceId: string, folderId: string): Promise<string[]> {
  const marker = `/${folderId}/`;
  const ids: string[] = [];
  await offlineDb.items
    .where('workspace')
    .equals(workspaceId)
    .filter((i) => i.path.includes(marker))
    .each((i) => {
      ids.push(i.id);
    });
  return ids;
}

// ============================================================================
// Tasks
// ============================================================================

export async function getLocalTasks(workspaceId: string): Promise<OfflineTask[]> {
  return offlineDb.tasks.where('workspace').equals(workspaceId).filter((t) => t._syncStatus !== 'deleted').toArray();
}

export async function getLocalTask(id: string): Promise<OfflineTask | undefined> {
  return offlineDb.tasks.get(id);
}

export async function saveLocalTask(task: OfflineTask): Promise<void> {
  await offlineDb.tasks.put(task);
}

export async function markTaskDeleted(id: string, hlc: HLCTimestamp): Promise<void> {
  await offlineDb.tasks.update(id, { _syncStatus: 'deleted', _hlc: hlc });
}

// ============================================================================
// Clock and sync bookkeeping
// ============================================================================

export async function saveHLCState(state: Omit<HLCState, 'id'>): Promise<void> {
  await offlineDb.hlcState.put({ ...state, id: 'hlc' });
}

export async function loadHLCState(): Promise<HLCState | undefined> {
  return offlineDb.hlcState.get('hlc');
}

export async function getSyncMeta(collection: SyncCollection, workspaceId: string): Promise<SyncMeta | undefined> {
  return offlineDb.syncMeta.get(`${collection}:${workspaceId}`);
}

/** Records a successful sync. Pass the server timestamp to enable delta syncs from it. */
export async function updateSyncMeta(collection: SyncCollection, workspaceId: string, serverTimestamp?: string): Promise<void> {
  const previous = await getSyncMeta(collection, workspaceId);
  await offlineDb.syncMeta.put({
    id: `${collection}:${workspaceId}`,
    lastSyncAt: Date.now(),
    lastServerTimestamp: serverTimestamp ?? previous?.lastServerTimestamp,
  });
}

/** Removes everything of a workspace from the device (sign-out, workspace switch). */
export async function clearWorkspaceData(workspaceId: string): Promise<void> {
  const itemIds = await offlineDb.items.where('workspace').equals(workspaceId).primaryKeys();
  await Promise.all([
    offlineDb.items.where('workspace').equals(workspaceId).delete(),
    offlineDb.itemDocs.bulkDelete(itemIds),
    offlineDb.tasks.where('workspace').equals(workspaceId).delete(),
    offlineDb.syncQueue.where('workspaceId').equals(workspaceId).delete(),
    offlineDb.uploadQueue.where('workspace').equals(workspaceId).delete(),
    offlineDb.syncMeta.where('id').anyOf([`items:${workspaceId}`, `tasks:${workspaceId}`]).delete(),
    offlineDb.baseRows.where('workspace').equals(workspaceId).delete(),
    offlineDb.baseQueue.where('workspace').equals(workspaceId).delete(),
    offlineDb.baseSync.where('workspace').equals(workspaceId).delete(),
  ]);
}
