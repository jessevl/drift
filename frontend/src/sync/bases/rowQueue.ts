/**
 * @file rowQueue.ts
 * @description The queue of row operations waiting for the server, per base, in IndexedDB: adding operations (one or many in one transaction), folding a `set` into the previous `set` or `create` of the same row, and reading the queue in replay order.
 * Used by: the base row sync (`baseRows.ts`).
 *
 * The queue is read through the `[base+createdAt]` index, so finding the operation a new one may fold into is one index
 * step, not a read and sort of the whole queue; a write to many rows adds its operations in one transaction.
 */
import type { RowOp } from '@/api/baseRowsApi';
import { devWarn } from '@/lib/config';
import type { CellValue } from '@/items/bases/types';
import { offlineDb, type QueuedRowOp } from '../offlineDb';

type Cells = Record<string, { v: CellValue; hlc: string }>;

let lastQueueTime = 0;
function queueTime(): number {
  lastQueueTime = Math.max(Date.now(), lastQueueTime + 1);
  return lastQueueTime;
}

const byBase = (base: string) => offlineDb.baseQueue.where('[base+createdAt]').between([base, -Infinity], [base, Infinity], true, true);

/** The queued operations of a base, oldest first. */
export async function queuedOps(base: string): Promise<QueuedRowOp[]> {
  return byBase(base).toArray();
}

/** How many operations of a base wait for the server. */
export async function pendingRowOps(base: string): Promise<number> {
  return offlineDb.baseQueue.where('base').equals(base).count();
}

/** The ids of the rows that have operations waiting. */
export async function pendingRowIds(base: string): Promise<Set<string>> {
  const ids = new Set<string>();
  await offlineDb.baseQueue.where('base').equals(base).each((q) => {
    ids.add(q.op.id);
  });
  return ids;
}

/** The previous operation folded with a `set` of the same row, or null when the set stands on its own. */
function fold(previous: QueuedRowOp | undefined, op: RowOp): QueuedRowOp | null {
  if (!previous || op.op !== 'set' || (previous.op.op !== 'set' && previous.op.op !== 'create') || previous.op.id !== op.id) return null;
  const merged: Cells = { ...previous.op.cells };
  for (const [field, cell] of Object.entries(op.cells)) {
    const existing = merged[field];
    if (!existing || cell.hlc > existing.hlc) merged[field] = cell;
  }
  return { ...previous, op: { ...previous.op, cells: merged } as RowOp, attempts: 0, retryAfter: undefined };
}

/**
 * Adds operations to the queue of a base in one transaction, in order, folding each into the one before it where that is
 * exact (a `set` after a `set` or `create` of the same row).
 */
export async function enqueueMany(base: string, workspace: string, ops: RowOp[]): Promise<void> {
  if (ops.length === 0) return;
  // A row operation without its base can never be sent (the request has no base to go to): it is not queued.
  if (base === '') {
    devWarn('[bases] a row operation without its base was not queued');
    return;
  }
  await offlineDb.transaction('rw', offlineDb.baseQueue, async () => {
    let previous = await byBase(base).last();
    const writes = new Map<string, QueuedRowOp>();
    for (const op of ops) {
      const folded = fold(previous, op);
      const next = folded ?? { id: `rop_${queueTime()}_${Math.random().toString(36).slice(2, 8)}`, base, workspace, op, createdAt: queueTime(), attempts: 0 };
      writes.set(next.id, next);
      previous = next;
    }
    await offlineDb.baseQueue.bulkPut([...writes.values()]);
  });
}

/** Adds one operation to the queue, folding it into the previous one where that is exact. */
export async function enqueue(base: string, workspace: string, op: RowOp): Promise<void> {
  await enqueueMany(base, workspace, [op]);
}
