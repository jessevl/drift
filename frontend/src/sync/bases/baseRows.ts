/**
 * @file baseRows.ts
 * @description Offline-first rows of a base: every local write lands in IndexedDB at once and is queued as a row operation; the queue goes to the server in batches of up to 1,000, and the rows the server answers with (the winners) are merged back, cell by cell, by clock. Bases of up to 5,000 rows are copied to the device in full through the changed-since window; larger bases keep the windows the views fetch as a cache.
 * Used by: the base row store (`stores/baseRowsStore.ts`), the e2e hooks.
 *
 * Realtime sends no per-row events: the server announces `folders/base:<id>` (debounced to 250 ms) and the client reads
 * what changed since its cursor. After a dropped connection every watched base reads its changes again.
 * Operations replay in the order they were made; consecutive `set`s of one row are merged into one, and a `set` of a
 * row whose `create` has not been sent yet becomes part of the `create`.
 */
import { fetchRowChanges, fetchRowsById, sendRowBatch, toBaseRow, type RowOp, type ServerRow } from '@/api/baseRowsApi';
import { generateId } from '@/api/client';
import { subscribeToFolder, subscribeToReconnect } from '@/api/itemsApi';
import type { CellValue } from '@/items/bases/types';
import { orderAfter } from '@/items/bases/order';
import { devWarn } from '@/lib/config';
import { serializeHLC, tick } from '../crdt';
import { offlineDb, type OfflineBaseRow, type QueuedRowOp } from '../offlineDb';
import { DELETE_CLOCK, ORDER_CLOCK, mergeRow } from './rowMerge';
import { enqueue, enqueueMany, pendingRowIds, pendingRowOps, queuedOps } from './rowQueue';

/** A base with at most this many rows is copied to the device in full. */
export const FULL_SYNC_ROW_LIMIT = 5000;

/** Rows a windowed base keeps on the device before the least recently fetched go. */
const WINDOW_CACHE_ROWS = 30_000;

const BATCH_SIZE = 1000;
const CHANGES_PAGE = 500;

// ---------------------------------------------------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------------------------------------------------

/** Rows of a base changed on this device (a local write, or what the server sent). */
export interface RowsChanged {
  base: string;
  /** The changed row ids, or null when many rows changed. */
  ids: string[] | null;
}

type Listener = (event: RowsChanged) => void;
const listeners = new Set<Listener>();

export function onRowsChanged(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function emit(event: RowsChanged): void {
  listeners.forEach((listener) => listener(event));
}

// ---------------------------------------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------------------------------------

/** Every row of a base on this device, trashed ones included, in order. */
export async function readLocalRows(base: string): Promise<OfflineBaseRow[]> {
  return offlineDb.baseRows.where('[base+order]').between([base, ''], [base, '￿']).toArray();
}

export { pendingRowOps };

// ---------------------------------------------------------------------------------------------------------------------
// Taking rows from the server
// ---------------------------------------------------------------------------------------------------------------------

/** Merges rows the server sent into IndexedDB. Returns the stored rows. */
export async function storeServerRows(base: string, workspace: string, rows: ServerRow[], options: { windowed?: boolean } = {}): Promise<OfflineBaseRow[]> {
  if (rows.length === 0) return [];
  const pending = await pendingRowIds(base);
  const stored: OfflineBaseRow[] = [];
  await offlineDb.transaction('rw', offlineDb.baseRows, async () => {
    const locals = await offlineDb.baseRows.bulkGet(rows.map((r) => r.id));
    const now = Date.now();
    rows.forEach((serverRow, i) => {
      const merged = mergeRow(locals[i], toBaseRow(serverRow, workspace, base), pending.has(serverRow.id));
      if (options.windowed) merged._seen = now;
      stored.push(merged);
    });
    await offlineDb.baseRows.bulkPut(stored);
  });
  return stored;
}

/** Evicts the least recently fetched rows of a windowed base beyond the cache size (never rows with pending changes). */
export async function trimRowCache(base: string): Promise<void> {
  const count = await offlineDb.baseRows.where('base').equals(base).count();
  if (count <= WINDOW_CACHE_ROWS) return;
  const pending = await pendingRowIds(base);
  const oldest = await offlineDb.baseRows.where('[base+_seen]').between([base, 0], [base, Infinity]).limit(count - WINDOW_CACHE_ROWS + 2000).primaryKeys();
  await offlineDb.baseRows.bulkDelete(oldest.filter((id) => !pending.has(id)));
}

/**
 * Reads the changed-since window from the stored cursor until it is complete and merges it into IndexedDB. A first call
 * on a base that fits `FULL_SYNC_ROW_LIMIT` leaves it `complete`. Returns the number of rows read.
 */
export async function pullChanges(base: string, workspace: string, options: { markComplete?: boolean } = {}): Promise<number> {
  const state = await offlineDb.baseSync.get(base);
  let since = state?.cursor?.[0] ?? '';
  let after = state?.cursor?.[1] ?? '';
  let total = 0;
  const changed: string[] = [];
  for (;;) {
    const page = await fetchRowChanges(base, since, after, CHANGES_PAGE);
    const stored = await storeServerRows(base, workspace, page.rows);
    total += stored.length;
    for (const row of stored) changed.push(row.id);
    const last = page.rows[page.rows.length - 1];
    if (last) {
      since = last.updated;
      after = last.id;
    }
    if (page.next.length === 0) break;
  }
  await offlineDb.baseSync.put({
    base,
    workspace,
    complete: options.markComplete === true || (state?.complete ?? false),
    cursor: total > 0 || state?.cursor ? [since, after] : null,
    lastSyncAt: Date.now(),
  });
  if (total > 0) emit({ base, ids: total > 200 ? null : changed });
  return total;
}

/** Makes sure a base that fits is on the device in full, and brings it up to date. A larger base is only brought up to date if it was complete. */
export async function syncBase(base: string, workspace: string, rowCount: number): Promise<{ complete: boolean }> {
  const state = await offlineDb.baseSync.get(base);
  if (rowCount <= FULL_SYNC_ROW_LIMIT || state?.complete) {
    await pullChanges(base, workspace, { markComplete: true });
    return { complete: true };
  }
  return { complete: false };
}

// ---------------------------------------------------------------------------------------------------------------------
// Local writes
// ---------------------------------------------------------------------------------------------------------------------

type Cells = Record<string, { v: CellValue; hlc: string }>;

const clockNow = () => serializeHLC(tick());

function cellsOf(values: Record<string, CellValue>, clock: string): Cells {
  const cells: Cells = {};
  for (const [field, v] of Object.entries(values)) cells[field] = { v: v === undefined ? null : v, hlc: clock };
  return cells;
}

/** What a caller says about a new row. */
export interface NewRowInput {
  id?: string;
  /** Where it goes; the end of the base when absent. */
  order?: string;
  parentRow?: string;
  cells?: Record<string, CellValue>;
}

/** Creates a row on this device and queues it. Returns the row. */
export async function createLocalRow(base: string, workspace: string, input: NewRowInput = {}): Promise<OfflineBaseRow> {
  const [row] = await createLocalRows(base, workspace, [input]);
  if (!row) throw new Error(`create a row in ${base}`);
  return row;
}

/** Creates rows on this device in one transaction and queues them together, so they reach the server in one batch. Rows without an order follow the last row, in the order given. */
export async function createLocalRows(base: string, workspace: string, inputs: NewRowInput[]): Promise<OfflineBaseRow[]> {
  if (inputs.length === 0) return [];
  const clock = clockNow();
  const now = new Date().toISOString();
  let after: string | null = null;
  // A base this device does not hold in full only knows some of its rows, so the key after the last one it holds can sit
  // in the middle of the base (or equal a key it has not seen). Such rows are appended by the server, which knows the
  // last row: the creates go without an order and the device shows a provisional one, without a clock, so the
  // server's key replaces it when the answer is merged.
  let partial: boolean | null = null;
  const rows: OfflineBaseRow[] = [];
  const serverOrdered = new Set<string>();
  for (const input of inputs) {
    const id = input.id ?? generateId();
    let order = input.order;
    if (order === undefined) {
      if (after === null) after = (await offlineDb.baseRows.where('[base+order]').between([base, ''], [base, '\uffff']).last())?.order ?? '';
      if (partial === null) partial = !(await offlineDb.baseSync.get(base))?.complete;
      order = orderAfter(after);
      after = order;
      if (partial) serverOrdered.add(id);
    }
    const values = input.cells ?? {};
    const data: Record<string, CellValue> = {};
    const hlc: Record<string, string> = serverOrdered.has(id) ? {} : { [ORDER_CLOCK]: clock };
    for (const [field, value] of Object.entries(values)) {
      if (value !== null && value !== undefined) data[field] = value;
      hlc[field] = clock;
    }
    rows.push({ id, base, workspace, order, parentRow: input.parentRow ?? '', data, calc: {}, hlc, seq: 0, created: now, updated: now, createdBy: '', updatedBy: '', deleted: '', _pending: true });
  }
  await offlineDb.baseRows.bulkPut(rows);
  await enqueueMany(
    base,
    workspace,
    rows.map((row, i): RowOp => ({ op: 'create', id: row.id, order: serverOrdered.has(row.id) ? '' : row.order, parentRow: row.parentRow, cells: cellsOf(inputs[i]?.cells ?? {}, clock) })),
  );
  emit({ base, ids: rows.map((r) => r.id) });
  scheduleFlush(base);
  return rows;
}

/** The cell clocks of rows on this device, by row id (rows the device does not hold are left out). */
export async function readCellClocks(ids: string[]): Promise<Map<string, Record<string, string>>> {
  const rows = await offlineDb.baseRows.bulkGet(ids);
  const out = new Map<string, Record<string, string>>();
  for (const row of rows) if (row) out.set(row.id, row.hlc);
  return out;
}

/** Writes cells of rows on this device and queues them: `changes` maps row ids to the new values of some fields (null clears). Returns the clock the cells were written with ('' when nothing was written). */
export async function setLocalCells(base: string, workspace: string, changes: Record<string, Record<string, CellValue>>): Promise<string> {
  const ids = Object.keys(changes);
  if (ids.length === 0) return '';
  const clock = clockNow();
  await offlineDb.transaction('rw', offlineDb.baseRows, async () => {
    const rows = await offlineDb.baseRows.bulkGet(ids);
    const updated: OfflineBaseRow[] = [];
    rows.forEach((row, i) => {
      const values = changes[ids[i] ?? ''];
      if (!row || !values) return; // not on this device: the operation is queued all the same
      const data = { ...row.data };
      const hlc = { ...row.hlc };
      for (const [field, value] of Object.entries(values)) {
        if (value === null || value === undefined) delete data[field];
        else data[field] = value;
        hlc[field] = clock;
      }
      updated.push({ ...row, data, hlc, _pending: true });
    });
    await offlineDb.baseRows.bulkPut(updated);
  });
  await enqueueMany(base, workspace, ids.map((id): RowOp => ({ op: 'set', id, cells: cellsOf(changes[id] ?? {}, clock) })));
  emit({ base, ids });
  scheduleFlush(base);
  return clock;
}

/** Moves a row (to a new position, and optionally under another row). */
export async function moveLocalRow(base: string, workspace: string, id: string, order: string, parentRow?: string): Promise<void> {
  const clock = clockNow();
  const row = await offlineDb.baseRows.get(id);
  if (row) await offlineDb.baseRows.put({ ...row, order, parentRow: parentRow ?? row.parentRow, hlc: { ...row.hlc, [ORDER_CLOCK]: clock }, _pending: true });
  await enqueue(base, workspace, { op: 'move', id, order, parentRow, hlc: clock });
  emit({ base, ids: [id] });
  scheduleFlush(base);
}

/** Moves rows to the trash. */
export async function deleteLocalRows(base: string, workspace: string, ids: string[]): Promise<void> {
  const clock = clockNow();
  const stamp = new Date().toISOString();
  await offlineDb.transaction('rw', offlineDb.baseRows, async () => {
    const rows = await offlineDb.baseRows.bulkGet(ids);
    await offlineDb.baseRows.bulkPut(rows.flatMap((row) => (row ? [{ ...row, deleted: stamp, hlc: { ...row.hlc, [DELETE_CLOCK]: clock }, _pending: true }] : [])));
  });
  await enqueueMany(base, workspace, ids.map((id): RowOp => ({ op: 'delete', id, hlc: clock })));
  emit({ base, ids });
  scheduleFlush(base);
}

/** Brings rows back from the trash. */
export async function restoreLocalRows(base: string, workspace: string, ids: string[]): Promise<void> {
  await offlineDb.transaction('rw', offlineDb.baseRows, async () => {
    const rows = await offlineDb.baseRows.bulkGet(ids);
    await offlineDb.baseRows.bulkPut(rows.flatMap((row) => (row ? [{ ...row, deleted: '', _pending: true }] : [])));
  });
  await enqueueMany(base, workspace, ids.map((id): RowOp => ({ op: 'restore', id })));
  emit({ base, ids });
  scheduleFlush(base);
}

// ---------------------------------------------------------------------------------------------------------------------
// Sending the queue
// ---------------------------------------------------------------------------------------------------------------------

const flushing = new Set<string>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
/** How long a write waits for company before it is sent (ms). */
export const FLUSH_DELAY_MS = 300;

function scheduleFlush(base: string, delay = FLUSH_DELAY_MS): void {
  if (timers.has(base)) return;
  timers.set(
    base,
    setTimeout(() => {
      timers.delete(base);
      void flushBase(base).catch((error: unknown) => devWarn('[bases] flush failed', error));
    }, delay),
  );
}

const online = () => (typeof navigator === 'undefined' ? true : navigator.onLine);

/** The operation to send for each queue entry, with the entries it covers. */
function nextBatch(queue: QueuedRowOp[]): QueuedRowOp[] {
  return queue.slice(0, BATCH_SIZE);
}

/** Sends the queued operations of a base, oldest first, in batches. Returns whether the queue is empty afterwards. */
export async function flushBase(base: string): Promise<boolean> {
  if (flushing.has(base) || !online()) return (await pendingRowOps(base)) === 0;
  flushing.add(base);
  try {
    for (;;) {
      const queue = await queuedOps(base);
      const blocked = queue.findIndex((q) => q.retryAfter !== undefined && q.retryAfter > Date.now());
      const due = blocked === -1 ? queue : queue.slice(0, blocked);
      if (due.length === 0) {
        // Everything left is waiting out a back-off. The timer that brought us here can fire a moment before the back-off
        // ends; without a new one the queue would sit there until something else wrote to the base.
        if (queue.length > 0) scheduleFlush(base, Math.max(50, Math.min(...queue.map((q) => q.retryAfter ?? 0)) - Date.now()));
        return queue.length === 0;
      }
      const batch = nextBatch(due);
      const first = batch[0];
      if (!first) return true;
      let response;
      try {
        response = await sendRowBatch(base, batch.map((q) => q.op));
      } catch (error) {
        const attempts = first.attempts + 1;
        // "Base not found" means the base itself has not reached the server yet (created a moment ago, or while offline): its
        // item syncs on its own, so look again soon instead of backing off for half a minute.
        const baseNotThereYet = typeof error === 'object' && error !== null && 'status' in error && error.status === 404;
        const backoff = baseNotThereYet ? Math.min(5000, 500 * attempts) : Math.min(30_000, 1000 * 2 ** Math.min(attempts, 5));
        await offlineDb.baseQueue.bulkPut(batch.map((q) => ({ ...q, attempts, lastError: error instanceof Error ? error.message : String(error), retryAfter: Date.now() + backoff })));
        scheduleFlush(base, backoff);
        return false;
      }
      await offlineDb.baseQueue.bulkDelete(batch.map((q) => q.id));
      // Rows the server answered with are the winners; merge them, then fetch rows whose operation was rejected.
      await storeServerRows(base, first.workspace, response.rows);
      const rejected = [...new Set(response.rejected.map((r) => batch[r.index]?.op.id).filter((id): id is string => typeof id === 'string'))];
      if (rejected.length > 0) {
        devWarn('[bases] the server rejected', response.rejected);
        const fresh = await fetchRowsById(base, rejected.slice(0, 200)).catch(() => [] as ServerRow[]);
        await storeServerRows(base, first.workspace, fresh);
      }
      await settleRows(base, batch.map((q) => q.op.id));
      emit({ base, ids: [...new Set(batch.map((q) => q.op.id))] });
    }
  } finally {
    flushing.delete(base);
  }
}

/**
 * Sends the queue and waits until it is empty, looking again while the server cannot take it yet (the base was made a moment
 * ago, or the connection is down for a short while). For actions the server performs from rows it must already hold.
 * Resolves false when the queue is still not empty after about ten seconds.
 */
export async function flushBaseSettled(base: string, tries = 20, waitMs = 500): Promise<boolean> {
  for (let attempt = 0; attempt < tries; attempt++) {
    if (await flushBase(base)) return true;
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }
  return false;
}

/** Clears `_pending` on the rows that have nothing left in the queue. */
async function settleRows(base: string, ids: string[]): Promise<void> {
  const pending = await pendingRowIds(base);
  const unique = [...new Set(ids)].filter((id) => !pending.has(id));
  const rows = await offlineDb.baseRows.bulkGet(unique);
  await offlineDb.baseRows.bulkPut(rows.flatMap((row) => (row?._pending ? [{ ...row, _pending: false }] : [])));
}

/** Sends every base's queue (the connection came back, the app started). */
export async function flushAllBases(): Promise<void> {
  const bases = new Set<string>();
  await offlineDb.baseQueue.each((q) => {
    bases.add(q.base);
  });
  // Operations queued without a base (a bug in 0.4.0's side panel paths) can never be sent: drop them instead of
  // retrying a request with no base in it on every start.
  if (bases.delete('')) await offlineDb.baseQueue.where('base').equals('').delete();
  await Promise.all([...bases].map((base) => flushBase(base).catch(() => false)));
}

// ---------------------------------------------------------------------------------------------------------------------
// Watching a base
// ---------------------------------------------------------------------------------------------------------------------

const watchers = new Map<string, { count: number; stop: () => void }>();

/**
 * Follows a base: when the server announces changed rows (or the connection came back after a drop), the changed rows are
 * read. `onWindowChange` runs when a windowed base (not complete on this device) must refetch what it shows. Calls are
 * counted; the subscription ends with the last stop.
 */
export function watchBase(base: string, workspace: string, onWindowChange: () => void): () => void {
  const existing = watchers.get(base);
  if (existing) {
    existing.count += 1;
  } else {
    const refresh = () => {
      void (async () => {
        const state = await offlineDb.baseSync.get(base);
        // One reload per announcement: a windowed base refetches its windows, a complete one pulls changes.
        if (state?.complete) await pullChanges(base, workspace);
        else onWindowChange();
      })().catch((error: unknown) => devWarn('[bases] refresh failed', error));
    };
    const stopFolder = subscribeToFolder(`base:${base}`, refresh);
    const stopReconnect = subscribeToReconnect(refresh);
    const onOnline = () => {
      void flushBase(base).catch(() => false);
      refresh();
    };
    if (typeof window !== 'undefined') window.addEventListener('online', onOnline);
    watchers.set(base, {
      count: 1,
      stop: () => {
        stopFolder();
        stopReconnect();
        if (typeof window !== 'undefined') window.removeEventListener('online', onOnline);
      },
    });
  }
  return () => {
    const w = watchers.get(base);
    if (!w) return;
    w.count -= 1;
    if (w.count <= 0) {
      w.stop();
      watchers.delete(base);
    }
  };
}
