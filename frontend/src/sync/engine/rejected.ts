/**
 * @file rejected.ts
 * @description Items the server refused to create. An item made offline stays on the device marked "Not saved" with the
 * server's reason, and the user can Retry (it is queued again with whatever the device holds now) or Discard it; its
 * content is never dropped silently.
 * Used by: the queue processor, the engine, the sync store.
 */
import { tick } from '../crdt';
import { deleteLocalItem, offlineDb, queueOperation, type OfflineItem, type SyncOperation } from '../offlineDb';
import { runExclusive } from './utils';

/** The server's own words for a refusal: the first field message of a validation error, else the response message. */
export function rejectionReason(err: unknown): string {
  const body = (err as { data?: { message?: unknown; data?: Record<string, { message?: unknown } | undefined> } } | null)?.data;
  for (const field of Object.values(body?.data ?? {})) {
    if (typeof field?.message === 'string' && field.message !== '') return field.message;
  }
  if (typeof body?.message === 'string' && body.message !== '') return body.message;
  const message = (err as { message?: unknown } | null)?.message;
  return typeof message === 'string' && message !== '' ? message : 'The server refused the item.';
}

/**
 * Marks the item of a rejected create as not saved and drops the operations queued against it (they would fail the same
 * way). Returns false when the device has no such item, so the caller falls back to refreshing from the server.
 */
export function markCreateRejected(op: SyncOperation, reason: string): Promise<boolean> {
  return runExclusive(async () => {
    const local = await offlineDb.items.get(op.recordId);
    if (!local || local._syncStatus === 'deleted') return false;
    await offlineDb.items.put({ ...local, _syncStatus: 'rejected', _rejection: reason });
    await offlineDb.syncQueue.where('workspaceId').equals(op.workspaceId).filter((queued) => queued.recordId === op.recordId && queued.operation !== 'create').delete();
    return true;
  });
}

/** What the "Not saved" list shows. */
export interface NotSavedItem {
  id: string;
  name: string;
  type: OfflineItem['type'];
  reason: string;
}

/** The rejected items of a workspace, shallowest first (a parent is retried before what is inside it). */
async function rejectedItems(workspaceId: string): Promise<OfflineItem[]> {
  const rows = await offlineDb.items.where('workspace').equals(workspaceId).filter((i) => i._syncStatus === 'rejected').toArray();
  return rows.sort((a, b) => a.path.length - b.path.length);
}

export async function listNotSaved(workspaceId: string): Promise<NotSavedItem[]> {
  return (await rejectedItems(workspaceId)).map((i) => ({ id: i.id, name: i.name, type: i.type, reason: i._rejection ?? '' }));
}

/** Rejected items at or below the given one. */
async function withRejectedBelow(item: OfflineItem): Promise<OfflineItem[]> {
  const marker = `/${item.id}/`;
  const below = (await rejectedItems(item.workspace)).filter((i) => i.id !== item.id && i.path.includes(marker));
  return [item, ...below];
}

/** Queues the create of a rejected item (and of rejected items inside it) again, from what the device holds now. Returns the ids. */
export function retryRejectedItem(id: string): Promise<string[]> {
  return runExclusive(async () => {
    const item = await offlineDb.items.get(id);
    if (!item || item._syncStatus !== 'rejected') return [];
    const batch = await withRejectedBelow(item);
    const hlc = tick();
    for (const entry of batch) {
      await offlineDb.items.put({ ...entry, _syncStatus: 'pending', _rejection: undefined, _hlc: hlc });
      await queueOperation({ collection: 'items', operation: 'create', recordId: entry.id, workspaceId: entry.workspace, changedFields: [], hlc });
    }
    return batch.map((i) => i.id);
  });
}

/** Removes a rejected item and everything on the device below it. Returns the ids removed. */
export function discardRejectedItem(id: string): Promise<string[]> {
  return runExclusive(async () => {
    const item = await offlineDb.items.get(id);
    if (!item || item._syncStatus !== 'rejected') return [];
    const marker = `/${id}/`;
    const doomed = await offlineDb.items.where('workspace').equals(item.workspace).filter((i) => i.id === id || i.path.includes(marker)).toArray();
    const ids = new Set(doomed.map((i) => i.id));
    await offlineDb.syncQueue.where('workspaceId').equals(item.workspace).filter((queued) => ids.has(queued.recordId)).delete();
    for (const entry of doomed) await deleteLocalItem(entry.id);
    return [...ids];
  });
}
