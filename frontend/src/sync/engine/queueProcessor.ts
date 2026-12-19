/**
 * @file queueProcessor.ts
 * @description Replays the queue of local operations against the server, oldest first, then uploads queued assets.
 * Ported from planneer@a73f6b2:frontend/src/lib/syncEngine/queueProcessor.ts
 *
 * A network failure or rate limit pauses the queue and retries later; a rejection retrying cannot fix drops the
 * operation and refreshes the record from the server, so one bad operation never blocks the ones behind it.
 * Used by: the engine.
 */
import { fetchItem } from '@/api/itemsApi';
import { fetchTask } from '@/api/taskRecordsApi';
import { devLog } from '@/lib/config';
import {
  deleteLocalItem,
  dequeueOperation,
  getLocalItem,
  getLocalTask,
  getPendingCount,
  getPendingOperations,
  markOperationFailed,
  offlineDb,
  saveLocalTask,
  updateSyncMeta,
  type SyncOperation,
} from '../offlineDb';
import { processUploadQueue } from '../uploadQueue';
import type { SyncEventEmitter } from './events';
import { claimForSending, sent, settleCopy } from './copyOutcomes';
import { syncedTask } from './itemMerge';
import { markCreateRejected, rejectionReason } from './rejected';
import { tick } from '../crdt';
import { withRecordLock } from './recordLocks';
import { applyServerItem, hasOtherPendingOps } from './serverResult';
import { syncOperation, type OperationContext } from './syncOperations';
import { describeError, isNetworkError, isPermanentError, runExclusive, stripTaskMetadata } from './utils';

export interface QueueRunner {
  workspaceId: string;
  isOnline: boolean;
  isProcessingRef: { current: boolean };
  emitter: SyncEventEmitter;
  scheduleSync: (delayMs?: number) => void;
  requestRefresh: () => void;
}

/**
 * Every record an operation touched locally: its ids, the folder a promote made, the page a demote returns and the
 * temporary copies a copy showed. A rejection refreshes all of them, which rolls the optimistic effect back.
 */
function recordIdsOf(op: SyncOperation): string[] {
  const ids = [op.recordId];
  const folderId = op.data?.folderId;
  if (typeof folderId === 'string' && folderId !== '') ids.push(folderId);
  for (const key of ['ids', 'related', 'tempIds']) {
    const list = op.data?.[key];
    if (Array.isArray(list)) ids.push(...list.filter((id): id is string => typeof id === 'string'));
  }
  return ids;
}

/** Marks the record synced when no queued operation concerns it any more. */
async function markSynced(op: SyncOperation): Promise<void> {
  await runExclusive(async () => {
    for (const id of recordIdsOf(op)) {
      if (await hasOtherPendingOps(op.workspaceId, id, op.id)) continue;
      const table = op.collection === 'tasks' ? offlineDb.tasks : offlineDb.items;
      const record = await table.get(id);
      if (record && record._syncStatus === 'pending') await table.update(id, { _syncStatus: 'synced' });
    }
  });
}

/** After a rejection: take the server's state of the affected records, or drop them when the server has none. */
async function refreshAfterRejection(op: SyncOperation, emitter: SyncEventEmitter): Promise<void> {
  if (op.collection === 'tasks') {
    const local = await getLocalTask(op.recordId);
    if (!local) return;
    const server = await fetchTask(op.recordId);
    if (server) await saveLocalTask(syncedTask(server, tick()));
    else await offlineDb.tasks.delete(op.recordId);
    emitter.emit({
      type: 'tasks-changed',
      data: server ? { action: 'update', record: stripTaskMetadata(syncedTask(server, tick())) } : { action: 'delete', recordId: op.recordId },
    });
    return;
  }
  for (const id of new Set(recordIdsOf(op))) {
    const server = await fetchItem(id);
    if (server) {
      await applyServerItem(server, emitter, op.id);
    } else if (await getLocalItem(id)) {
      await deleteLocalItem(id);
      emitter.emit({ type: 'items-changed', data: { action: 'delete', recordId: id } });
    }
  }
}

async function executeOperation(op: SyncOperation, runner: QueueRunner): Promise<void> {
  const context: OperationContext = { emitter: runner.emitter, requestRefresh: runner.requestRefresh };
  // Realtime events for the record wait until the operation is stored, then recognise their own echo.
  try {
    await withRecordLock(op.recordId, () => syncOperation(op, context));
  } finally {
    sent(op.id);
  }
  await updateSyncMeta(op.collection, op.workspaceId);
}

/** Processes the queue of one workspace. */
export async function processQueue(runner: QueueRunner): Promise<void> {
  const { workspaceId, emitter, isProcessingRef } = runner;
  if (!workspaceId || isProcessingRef.current || !runner.isOnline) return;

  isProcessingRef.current = true;
  emitter.emit({ type: 'sync-start' });
  let stopped = false;

  try {
    // Operations queued while this run is in flight (a rename made while its create is being pushed) are not in the snapshot,
    // and the `scheduleSync` that followed them returned at the `isProcessingRef` guard: take another snapshot until a pass
    // leaves nothing behind, or they would wait for the next unrelated trigger.
    let pass = await getPendingOperations(workspaceId);
    while (pass.length > 0 && !stopped) {
      for (const op of pass) {
        // A copy that Undo cancelled after this snapshot was taken is gone from the queue: it is not sent.
        if (!claimForSending(op.id)) continue;
        try {
          await executeOperation(op, runner);
          await dequeueOperation(op.id);
          await markSynced(op);
          emitter.emit({ type: 'op-synced', data: { recordId: op.recordId } });
        } catch (error) {
          const failure = error as { status?: number; message?: string; data?: unknown };
          devLog('[SyncEngine] Operation failed:', { op: op.operation, collection: op.collection, id: op.recordId, status: failure.status, message: failure.message });

          if (isNetworkError(error)) {
            // The operation is fine and the connection is not: pause the queue instead of burning retries.
            const rateLimited = failure.status === 429;
            await markOperationFailed(op.id, describeError(error));
            emitter.emit({
              type: 'sync-error',
              data: {
                operation: op.operation,
                message: rateLimited ? 'Rate limit exceeded - retrying shortly' : 'Network error - will retry when the connection is back',
                recordId: op.recordId,
                transient: true,
              },
            });
            runner.scheduleSync(rateLimited ? 10_000 : 5_000);
            stopped = true;
            break;
          }

          if (isPermanentError(error)) {
            await dequeueOperation(op.id);
            // A refused copy made nothing for an Undo to remove.
            if (op.operation === 'copy') settleCopy(op.id, []);
            // An item made on the device that the server refuses stays there as "Not saved" instead of vanishing.
            if (op.collection === 'items' && op.operation === 'create' && (await markCreateRejected(op, rejectionReason(error)))) {
              emitter.emit({ type: 'not-saved-changed' });
              emitter.emit({ type: 'sync-error', data: { operation: op.operation, message: `The server refused to save this item: ${rejectionReason(error)}`, recordId: op.recordId } });
              continue;
            }
            emitter.emit({
              type: 'sync-error',
              data: { operation: op.operation, message: `The server rejected the change (${failure.message ?? failure.status}); it was dropped.`, recordId: op.recordId },
            });
            await refreshAfterRejection(op, emitter).catch((e: unknown) => devLog('[SyncEngine] Refresh after rejection failed:', e));
            continue;
          }

          // Operations replay in order, so the queue waits for this one instead of letting later ones overtake it.
          await markOperationFailed(op.id, describeError(error));
          emitter.emit({ type: 'sync-error', data: { operation: op.operation, message: describeError(error), recordId: op.recordId, transient: true } });
          runner.scheduleSync(5_000);
          stopped = true;
          break;
        }
      }
      pass = stopped ? [] : await getPendingOperations(workspaceId);
    }

    emitter.emit({ type: 'sync-complete', data: { pendingCount: await getPendingCount(workspaceId) } });

    await processUploadQueue(workspaceId).catch((error: unknown) => {
      emitter.emit({ type: 'sync-error', data: { operation: 'upload', message: `Asset upload failed: ${describeError(error)}` } });
    });
  } catch (error) {
    devLog('[SyncEngine] Queue processing failed:', error);
    emitter.emit({ type: 'sync-error', data: { message: describeError(error) } });
  } finally {
    isProcessingRef.current = false;
  }

  // An operation recorded after the last pass found the queue empty (while the upload queue ran, say) asked for a sync that
  // returned at the guard above: nobody would push it until the next unrelated trigger, and a quick Undo stayed local.
  if (!stopped && (await getPendingOperations(workspaceId).catch(() => [])).length > 0) runner.scheduleSync(0);
}
