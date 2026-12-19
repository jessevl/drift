/**
 * @file baseRows.test.ts
 * @description The row sync against a fake server that merges like the real one: rows created in a batch go in one batch, two devices editing different cells of one row both survive, offline edits are queued and sent on reconnect, a delete racing an edit restores the row with the edit, the changed-since window brings a device up to date, queued sets fold together, writes to many rows queue in one go, and a row added to a base the device does not hold in full is appended by the server.
 * @vitest-environment jsdom
 */
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BatchResponse, ChangesPage, RowOp, ServerRow } from '@/api/baseRowsApi';
import { orderAfter } from '@/items/bases/order';

/** Merges operations the way backend/internal/bases/batch.go does. */
class FakeBaseServer {
  rows = new Map<string, ServerRow>();
  batches = 0;
  private tick = 0;
  online = true;
  /** Answers 404 "Base not found" while the base item has not reached the server. */
  baseMissing = false;

  private stamp(): string {
    this.tick += 1;
    return `2026-01-01 00:00:${String(this.tick).padStart(6, '0')}Z`;
  }

  /** Every batch as it arrived. */
  sent: RowOp[][] = [];

  batch(ops: RowOp[]): BatchResponse {
    if (!this.online) throw new Error('offline');
    this.sent.push(ops);
    if (this.baseMissing) throw Object.assign(new Error('Base not found.'), { status: 404 });
    this.batches += 1;
    const touched = new Map<string, ServerRow>();
    const get = (id: string) => this.rows.get(id);
    for (const op of ops) {
      let row = get(op.id);
      if (op.op === 'create' && !row) {
        // A create without an order is appended after the base's last row, as batch.go does.
        const order = op.order || orderAfter([...this.rows.values()].reduce((max, r) => (r.order > max ? r.order : max), ''));
        row = { id: op.id, order, parentRow: op.parentRow ?? '', data: {}, calc: {}, hlc: { _order: '0' }, seq: this.rows.size + 1, created: '', updated: '', createdBy: '', updatedBy: '', deleted: '' };
        this.rows.set(op.id, row);
      }
      if (!row) continue;
      if (op.op === 'create' || op.op === 'set') {
        const hlc = row.hlc ?? {};
        const data = row.data ?? {};
        let restore = false;
        for (const [field, cell] of Object.entries(op.cells)) {
          if ((hlc[field] ?? '') >= cell.hlc) continue;
          if (cell.v === null) delete data[field];
          else data[field] = cell.v;
          hlc[field] = cell.hlc;
          if (row.deleted !== '' && cell.hlc > (hlc._del ?? '')) restore = true;
        }
        if (restore) row.deleted = '';
        row.data = data;
        row.hlc = hlc;
      } else if (op.op === 'delete') {
        const newest = Math.max(...Object.entries(row.hlc ?? {}).filter(([k]) => k !== '_del' && k !== '_order').map(([, v]) => (v > op.hlc ? 1 : 0)), 0);
        if (row.deleted === '' && newest === 0) {
          row.deleted = 'now';
          row.hlc = { ...row.hlc, _del: op.hlc };
        }
      } else if (op.op === 'restore') {
        row.deleted = '';
      } else if (op.op === 'move') {
        if (op.order) row.order = op.order;
        if (op.parentRow !== undefined) row.parentRow = op.parentRow;
      }
      row.updated = this.stamp();
      touched.set(row.id, row);
    }
    return { rows: [...touched.values()].map((r) => structuredClone(r)), rejected: [], rowsEpoch: 'e', rowCount: this.rows.size };
  }

  changes(since: string, after: string, limit: number): ChangesPage {
    if (!this.online) throw new Error('offline');
    const all = [...this.rows.values()].filter((r) => r.updated > since || (r.updated === since && r.id > after)).sort((a, b) => (a.updated === b.updated ? (a.id < b.id ? -1 : 1) : a.updated < b.updated ? -1 : 1));
    const rows = all.slice(0, limit).map((r) => structuredClone(r));
    const more = all.length > limit;
    const last = rows[rows.length - 1];
    return { rows, next: more && last ? [last.updated, last.id] : [], rowsEpoch: 'e', now: '' };
  }
}

type SyncModule = typeof import('./baseRows');
type DbModule = typeof import('../offlineDb');

interface Device {
  sync: SyncModule;
  db: DbModule;
}

let server: FakeBaseServer;
let clientCount = 0;

async function device(): Promise<Device> {
  clientCount += 1;
  vi.resetModules();
  vi.doMock('@/api/baseRowsApi', async () => {
    const real = await vi.importActual<typeof import('@/api/baseRowsApi')>('@/api/baseRowsApi');
    return {
      ...real,
      sendRowBatch: async (_base: string, ops: RowOp[]) => server.batch(ops),
      fetchRowChanges: async (_base: string, since: string, after: string, limit = 500) => server.changes(since, after, limit),
      fetchRowsById: async (_base: string, ids: string[]) => ids.flatMap((id) => (server.rows.has(id) ? [structuredClone(server.rows.get(id) as ServerRow)] : [])),
    };
  });
  vi.doMock('@/api/itemsApi', () => ({ subscribeToFolder: () => () => undefined, subscribeToReconnect: () => () => undefined }));
  const factory = new IDBFactory();
  globalThis.indexedDB = factory;
  const { default: Dexie } = await import('dexie');
  Dexie.dependencies.indexedDB = factory;
  localStorage.setItem('drift_node_id', `node${clientCount}`);
  const db = await import('../offlineDb');
  await db.offlineDb.open();
  (await import('../crdt')).getHLC();
  const sync = await import('./baseRows');
  return { sync, db };
}

beforeEach(() => {
  server = new FakeBaseServer();
  vi.useRealTimers();
});

afterEach(() => {
  vi.restoreAllMocks();
});

const valuesOf = async (d: Device, id: string) => (await d.db.offlineDb.baseRows.get(id))?.data;
const flushed = async (d: Device) => {
  await vi.waitFor(async () => expect(await d.sync.pendingRowOps('b1')).toBe(0));
};

describe('base row sync', () => {
  it('writes locally at once and sends the queue in one batch', async () => {
    const a = await device();
    await a.sync.createLocalRow('b1', 'w', { id: 'rowaaaaaaaaaaa1', cells: { f_name: 'Apple' } });
    await a.sync.setLocalCells('b1', 'w', { rowaaaaaaaaaaa1: { f_qty: 3 } });
    expect(await valuesOf(a, 'rowaaaaaaaaaaa1')).toEqual({ f_name: 'Apple', f_qty: 3 });
    expect((await a.db.offlineDb.baseRows.get('rowaaaaaaaaaaa1'))?._pending).toBe(true);

    await flushed(a);
    expect(server.batches).toBe(1);
    expect(server.rows.get('rowaaaaaaaaaaa1')?.data).toEqual({ f_name: 'Apple', f_qty: 3 });
    await vi.waitFor(async () => expect((await a.db.offlineDb.baseRows.get('rowaaaaaaaaaaa1'))?._pending).toBe(false));
  });

  it('creates many rows in order and sends them in one batch, and reports the clock of a write', async () => {
    const a = await device();
    const before = await a.sync.createLocalRow('b1', 'w');
    const made = await a.sync.createLocalRows('b1', 'w', [{ cells: { f_name: 'x' } }, { cells: { f_name: 'y' } }, { cells: { f_name: 'z' } }]);
    expect(made.map((r) => r.data.f_name)).toEqual(['x', 'y', 'z']);
    expect(made.every((r, i) => r.order > (i === 0 ? before.order : (made[i - 1]?.order ?? '')))).toBe(true);
    const clock = await a.sync.setLocalCells('b1', 'w', { [made[0]?.id ?? '']: { f_qty: 1 } });
    expect((await a.sync.readCellClocks([made[0]?.id ?? ''])).get(made[0]?.id ?? '')?.f_qty).toBe(clock);
    await flushed(a);
    expect(server.batches).toBe(1);
    expect(server.rows.size).toBe(4);
  });

  it('appends new rows after the last one', async () => {
    const a = await device();
    const first = await a.sync.createLocalRow('b1', 'w');
    const second = await a.sync.createLocalRow('b1', 'w');
    expect(second.order > first.order).toBe(true);
    await flushed(a);
  });

  it('keeps both devices edits to different cells of one row', async () => {
    const a = await device();
    await a.sync.createLocalRow('b1', 'w', { id: 'rowaaaaaaaaaaa1', cells: { f_name: 'one', f_qty: 1 } });
    await flushed(a);
    const b = await device();
    await b.sync.pullChanges('b1', 'w');
    expect(await valuesOf(b, 'rowaaaaaaaaaaa1')).toEqual({ f_name: 'one', f_qty: 1 });

    // Both go offline, edit different cells, and reconnect in turn.
    server.online = false;
    await a.sync.setLocalCells('b1', 'w', { rowaaaaaaaaaaa1: { f_name: 'from A' } });
    await new Promise((r) => setTimeout(r, 5));
    await b.sync.setLocalCells('b1', 'w', { rowaaaaaaaaaaa1: { f_qty: 42 } });
    server.online = true;
    await a.sync.flushBase('b1');
    await b.sync.flushBase('b1');
    await a.sync.pullChanges('b1', 'w');
    await b.sync.pullChanges('b1', 'w');

    for (const d of [a, b]) expect(await valuesOf(d, 'rowaaaaaaaaaaa1')).toEqual({ f_name: 'from A', f_qty: 42 });
    expect(server.rows.get('rowaaaaaaaaaaa1')?.data).toEqual({ f_name: 'from A', f_qty: 42 });
  });

  it('resolves the same cell to the later write on every device', async () => {
    const a = await device();
    await a.sync.createLocalRow('b1', 'w', { id: 'rowaaaaaaaaaaa1', cells: { f_name: 'start' } });
    await flushed(a);
    const b = await device();
    await b.sync.pullChanges('b1', 'w');

    server.online = false;
    await a.sync.setLocalCells('b1', 'w', { rowaaaaaaaaaaa1: { f_name: 'earlier' } });
    await new Promise((r) => setTimeout(r, 5));
    await b.sync.setLocalCells('b1', 'w', { rowaaaaaaaaaaa1: { f_name: 'later' } });
    server.online = true;
    await b.sync.flushBase('b1'); // the later write arrives first
    await a.sync.flushBase('b1');
    await a.sync.pullChanges('b1', 'w');
    await b.sync.pullChanges('b1', 'w');
    for (const d of [a, b]) expect((await valuesOf(d, 'rowaaaaaaaaaaa1'))?.f_name).toBe('later');
  });

  it('a delete racing an edit restores the row with the edit', async () => {
    const a = await device();
    await a.sync.createLocalRow('b1', 'w', { id: 'rowaaaaaaaaaaa1', cells: { f_name: 'x' } });
    await flushed(a);
    const b = await device();
    await b.sync.pullChanges('b1', 'w');

    server.online = false;
    await a.sync.deleteLocalRows('b1', 'w', ['rowaaaaaaaaaaa1']);
    await new Promise((r) => setTimeout(r, 5));
    await b.sync.setLocalCells('b1', 'w', { rowaaaaaaaaaaa1: { f_name: 'edited' } });
    server.online = true;
    await a.sync.flushBase('b1');
    await b.sync.flushBase('b1');
    await a.sync.pullChanges('b1', 'w');
    for (const d of [a, b]) {
      const row = await d.db.offlineDb.baseRows.get('rowaaaaaaaaaaa1');
      expect(row?.deleted).toBe('');
      expect(row?.data.f_name).toBe('edited');
    }
  });

  it('keeps queued edits while offline and sends them on reconnect', async () => {
    const a = await device();
    server.online = false;
    await a.sync.createLocalRow('b1', 'w', { id: 'rowaaaaaaaaaaa1', cells: { f_name: 'offline' } });
    expect(await a.sync.flushBase('b1')).toBe(false);
    expect(await a.sync.pendingRowOps('b1')).toBe(1);
    server.online = true;
    // The failed attempt backs off; a reconnect sends at once.
    await a.db.offlineDb.baseQueue.toCollection().modify({ retryAfter: undefined });
    expect(await a.sync.flushBase('b1')).toBe(true);
    expect(server.rows.get('rowaaaaaaaaaaa1')?.data).toEqual({ f_name: 'offline' });
  });

  it('never queues a row operation without its base, and drops ones an older version queued', async () => {
    const a = await device();
    await a.sync.setLocalCells('', 'w', { rowaaaaaaaaaaa1: { f_name: 'lost' } });
    expect(await a.db.offlineDb.baseQueue.count()).toBe(0);
    // A queue entry with an empty base (written by 0.4.0) is dropped by the next start instead of being sent forever.
    await a.db.offlineDb.baseQueue.put({ id: 'rop_old', base: '', workspace: 'w', op: { op: 'delete', id: 'rowaaaaaaaaaaa1', hlc: '1' }, createdAt: 1, attempts: 0 });
    await a.sync.flushAllBases();
    expect(await a.db.offlineDb.baseQueue.count()).toBe(0);
  });

  it('looks again soon when the base itself has not reached the server yet', async () => {
    const a = await device();
    server.baseMissing = true;
    await a.sync.createLocalRow('b1', 'w', { id: 'rowaaaaaaaaaaa1', cells: { f_name: 'early' } });
    expect(await a.sync.flushBase('b1')).toBe(false);
    const [queued] = await a.db.offlineDb.baseQueue.toArray();
    // A 404 retries within a second or so, not after the half-minute an unknown error backs off to.
    expect((queued?.retryAfter ?? 0) - Date.now()).toBeLessThanOrEqual(1000);
    server.baseMissing = false;
    await a.db.offlineDb.baseQueue.toCollection().modify({ retryAfter: undefined });
    expect(await a.sync.flushBase('b1')).toBe(true);
    expect(server.rows.get('rowaaaaaaaaaaa1')?.data).toEqual({ f_name: 'early' });
  });

  it('a call that finds the queue backing off sets a timer, so the queue does not stall', async () => {
    const a = await device();
    server.baseMissing = true;
    await a.sync.createLocalRow('b1', 'w', { id: 'rowaaaaaaaaaaa1', cells: { f_name: 'early' } });
    expect(await a.sync.flushBase('b1')).toBe(false); // 404: backing off about half a second
    server.baseMissing = false;
    expect(await a.sync.flushBase('b1')).toBe(false); // still backing off: nothing sent, but a timer is set
    await vi.waitFor(async () => expect(await a.sync.pendingRowOps('b1')).toBe(0), { timeout: 4000 });
    expect(server.rows.get('rowaaaaaaaaaaa1')?.data).toEqual({ f_name: 'early' });
  });

  it('flushBaseSettled keeps looking until a base that was not there yet takes the queue', async () => {
    const a = await device();
    server.baseMissing = true;
    await a.sync.createLocalRow('b1', 'w', { id: 'rowaaaaaaaaaaa1', cells: { f_name: 'early' } });
    setTimeout(() => {
      server.baseMissing = false;
    }, 120);
    expect(await a.sync.flushBaseSettled('b1', 20, 50)).toBe(true);
    expect(server.rows.get('rowaaaaaaaaaaa1')?.data).toEqual({ f_name: 'early' });
  });

  it('brings a second device up to date through the changed-since window, in pages', async () => {
    const a = await device();
    for (let i = 0; i < 12; i++) await a.sync.createLocalRow('b1', 'w', { cells: { f_name: `Row ${i}` } });
    await flushed(a);
    const b = await device();
    expect(await b.sync.syncBase('b1', 'w', 12)).toEqual({ complete: true });
    const rows = await b.sync.readLocalRows('b1');
    expect(rows.map((r) => r.data.f_name)).toEqual(Array.from({ length: 12 }, (_, i) => `Row ${i}`));
    // A second pull has nothing new.
    expect(await b.sync.pullChanges('b1', 'w')).toBe(0);
    // A base too big for the device is not copied.
    const c = await device();
    expect(await c.sync.syncBase('b1', 'w', 90_000)).toEqual({ complete: false });
    expect(await c.sync.readLocalRows('b1')).toEqual([]);
  });

  it('folds consecutive sets of one row into one queued operation', async () => {
    const a = await device();
    server.online = false;
    await a.sync.createLocalRow('b1', 'w', { id: 'rowaaaaaaaaaaa1', cells: { f_name: 'a' } });
    await a.sync.setLocalCells('b1', 'w', { rowaaaaaaaaaaa1: { f_name: 'b' } });
    await a.sync.setLocalCells('b1', 'w', { rowaaaaaaaaaaa1: { f_qty: 5 } });
    expect(await a.sync.pendingRowOps('b1')).toBe(1);
    const queued = await a.db.offlineDb.baseQueue.toArray();
    expect(queued[0]?.op).toMatchObject({ op: 'create', cells: { f_name: { v: 'b' }, f_qty: { v: 5 } } });
  });

  it('queues a write to many rows in order, folding only into the same row', async () => {
    const a = await device();
    server.online = false;
    await a.sync.createLocalRow('b1', 'w', { id: 'rowaaaaaaaaaaa1', cells: { f_name: 'a' } });
    await a.sync.createLocalRow('b1', 'w', { id: 'rowaaaaaaaaaaa2', cells: { f_name: 'b' } });
    // The first set folds into the create of row 2 only when row 2 comes first; here row 1 comes first.
    await a.sync.setLocalCells('b1', 'w', { rowaaaaaaaaaaa1: { f_qty: 1 }, rowaaaaaaaaaaa2: { f_qty: 2 } });
    await a.sync.setLocalCells('b1', 'w', { rowaaaaaaaaaaa2: { f_qty: 3 } });
    await a.sync.deleteLocalRows('b1', 'w', ['rowaaaaaaaaaaa1', 'rowaaaaaaaaaaa2']);
    const queued = await a.db.offlineDb.baseQueue.orderBy('createdAt').toArray();
    expect(queued.map((q) => [q.op.op, q.op.id])).toEqual([
      ['create', 'rowaaaaaaaaaaa1'],
      ['create', 'rowaaaaaaaaaaa2'],
      ['set', 'rowaaaaaaaaaaa1'],
      ['set', 'rowaaaaaaaaaaa2'],
      ['delete', 'rowaaaaaaaaaaa1'],
      ['delete', 'rowaaaaaaaaaaa2'],
    ]);
    expect(queued[3]?.op).toMatchObject({ cells: { f_qty: { v: 3 } } });
    server.online = true;
    await a.db.offlineDb.baseQueue.toCollection().modify({ retryAfter: undefined });
    expect(await a.sync.flushBase('b1')).toBe(true);
    expect(server.sent.at(-1)?.map((op) => op.op)).toEqual(['create', 'create', 'set', 'set', 'delete', 'delete']);
    expect(server.rows.get('rowaaaaaaaaaaa2')).toMatchObject({ data: { f_name: 'b', f_qty: 3 }, deleted: 'now' });
  });

  it('lets the server append a new row to a base the device does not hold in full', async () => {
    // The server has six rows; this device holds only the first (a window of a large base).
    for (let i = 0; i < 6; i++) {
      const id = `rowserver00000${i}`;
      server.rows.set(id, { id, order: `V0000${i}`, parentRow: '', data: {}, calc: {}, hlc: { _order: '0' }, seq: i + 1, created: '', updated: '', createdBy: '', updatedBy: '', deleted: '' });
    }
    const a = await device();
    await a.db.offlineDb.baseSync.put({ base: 'b1', workspace: 'w', complete: false, cursor: null, lastSyncAt: 0 });
    await a.sync.storeServerRows('b1', 'w', [structuredClone(server.rows.get('rowserver000000') as ServerRow)], { windowed: true });

    const row = await a.sync.createLocalRow('b1', 'w', { id: 'rownewaaaaaaaa1' });
    expect(row.order).toBe('V00001'); // provisional: right after the one row it holds, which the server has taken
    expect((await a.db.offlineDb.baseQueue.toArray())[0]?.op).toMatchObject({ op: 'create', order: '' });
    await flushed(a);
    // After every row the server holds (a queue left over by an earlier test may have appended one more meanwhile).
    const appended = server.rows.get('rownewaaaaaaaa1')?.order ?? '';
    expect(appended > 'V00005').toBe(true);
    await vi.waitFor(async () => expect((await a.db.offlineDb.baseRows.get('rownewaaaaaaaa1'))?.order).toBe(appended));
  });

  it('orders a new row on the device when it holds the whole base', async () => {
    const a = await device();
    await a.db.offlineDb.baseSync.put({ base: 'b1', workspace: 'w', complete: true, cursor: null, lastSyncAt: 0 });
    const row = await a.sync.createLocalRow('b1', 'w', { id: 'rowaaaaaaaaaaa1' });
    expect((await a.db.offlineDb.baseQueue.toArray())[0]?.op).toMatchObject({ op: 'create', order: row.order });
    await flushed(a);
    expect(server.rows.get('rowaaaaaaaaaaa1')?.order).toBe(row.order);
  });

  it('moves a row and trashes and restores rows', async () => {
    const a = await device();
    await a.sync.createLocalRow('b1', 'w', { id: 'rowaaaaaaaaaaa1', cells: { f_name: 'x' } });
    await flushed(a);
    await a.sync.moveLocalRow('b1', 'w', 'rowaaaaaaaaaaa1', 'A');
    await a.sync.deleteLocalRows('b1', 'w', ['rowaaaaaaaaaaa1']);
    await flushed(a);
    expect(server.rows.get('rowaaaaaaaaaaa1')).toMatchObject({ order: 'A', deleted: 'now' });
    await a.sync.restoreLocalRows('b1', 'w', ['rowaaaaaaaaaaa1']);
    await flushed(a);
    expect(server.rows.get('rowaaaaaaaaaaa1')?.deleted).toBe('');
    expect((await a.db.offlineDb.baseRows.get('rowaaaaaaaaaaa1'))?.deleted).toBe('');
  });
});
