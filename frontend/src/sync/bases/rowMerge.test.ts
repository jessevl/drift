/**
 * @file rowMerge.test.ts
 * @description Row merging: different cells of one row both survive, the same cell goes to the higher clock, an edit newer than a delete restores the row, and a delete older than an edit loses.
 */
import { describe, expect, it } from 'vitest';
import { mergeRow } from './rowMerge';
import type { OfflineBaseRow } from '../offlineDb';

const clock = (ts: number, node = 'aa') => `${String(ts).padStart(15, '0')}:000000:${node}`;

function row(data: Record<string, unknown>, hlc: Record<string, string>, extra: Partial<OfflineBaseRow> = {}): OfflineBaseRow {
  return {
    id: 'r1',
    base: 'b1',
    workspace: 'w1',
    order: 'V00001',
    parentRow: '',
    data,
    calc: {},
    hlc,
    seq: 1,
    created: '2026-01-01 00:00:00.000Z',
    updated: '2026-01-01 00:00:00.000Z',
    createdBy: 'u',
    updatedBy: 'u',
    deleted: '',
    ...extra,
  };
}

describe('mergeRow', () => {
  it('keeps both devices edits to different cells', () => {
    const local = row({ name: 'mine', qty: 1 }, { name: clock(30), qty: clock(10) }, { _pending: true });
    const server = row({ name: 'old', qty: 7 }, { name: clock(10), qty: clock(20, 'bb') });
    const merged = mergeRow(local, server, true);
    expect(merged.data).toEqual({ name: 'mine', qty: 7 });
    expect(merged.hlc).toMatchObject({ name: clock(30), qty: clock(20, 'bb') });
  });

  it('gives the same cell to the higher clock, and ties to the node that sorts higher on both sides', () => {
    const a = row({ name: 'A' }, { name: clock(10, 'aa') });
    const b = row({ name: 'B' }, { name: clock(10, 'bb') });
    expect(mergeRow(a, b, false).data.name).toBe('B');
    expect(mergeRow(b, a, false).data.name).toBe('B');
  });

  it('a cleared cell keeps its clock, so an older write cannot bring it back', () => {
    const local = row({}, { qty: clock(30) });
    const server = row({ qty: 99 }, { qty: clock(25) });
    const merged = mergeRow(local, server, false);
    expect(merged.data).toEqual({});
    expect(merged.hlc.qty).toBe(clock(30));
  });

  it('takes the position with the higher _order clock', () => {
    const local = row({}, { _order: clock(50) }, { order: 'V00009', parentRow: 'p' });
    const server = row({}, { _order: clock(40) }, { order: 'V00002' });
    const merged = mergeRow(local, server, false);
    expect(merged.order).toBe('V00009');
    expect(merged.parentRow).toBe('p');
    expect(mergeRow(server, local, false).order).toBe('V00009');
  });

  it('follows the servers delete, unless an unconfirmed local edit is newer than it', () => {
    const server = row({ name: 'x' }, { name: clock(10), _del: clock(40) }, { deleted: '2026-02-02 00:00:00.000Z' });
    expect(mergeRow(row({ name: 'x' }, { name: clock(10) }), server, false).deleted).not.toBe('');
    const editedLater = row({ name: 'y' }, { name: clock(60) }, { _pending: true });
    expect(mergeRow(editedLater, server, true).deleted).toBe('');
    const editedEarlier = row({ name: 'y' }, { name: clock(30) }, { _pending: true });
    expect(mergeRow(editedEarlier, server, true).deleted).not.toBe('');
  });

  it('takes a row it does not have as it is', () => {
    const server = row({ name: 'x' }, { name: clock(10) });
    expect(mergeRow(undefined, server, false)).toMatchObject({ data: { name: 'x' }, _pending: false });
  });
});
