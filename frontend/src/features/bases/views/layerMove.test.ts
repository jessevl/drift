/**
 * @file layerMove.test.ts
 * @description Tests of moving a calendar event to another layer: the value a date-only or a date-time field gets (times dropped or kept, ranges kept, a one-day range folded), which fields refuse and why, the two cells one move writes (the source cleared), the other of two layers, and the event menu's entries.
 */
import { describe, expect, it, vi } from 'vitest';
import type { BaseRow, FieldDef } from '@/items/bases/types';
import { layerMenuEntries } from './layerMenu';
import { hasLayerValue, layerMoveCells, layerMoveRefusal, layerRefusal, layerValueFor, otherLayer } from './layerMove';

const due: FieldDef = { id: 'f_due', name: 'Due', type: 'date', config: {} };
const start: FieldDef = { id: 'f_start', name: 'Start', type: 'date', config: { time: true } };
const locked: FieldDef = { id: 'f_lock', name: 'Signed', type: 'date', config: {}, readOnly: true };
const formula: FieldDef = { id: 'f_calc', name: 'Deadline', type: 'formula', config: { resultType: 'date' } };
const row = (data: Record<string, unknown>): BaseRow => ({ id: 'r1', data, calc: {}, hlc: {} }) as unknown as BaseRow;

describe('the value a layer move writes', () => {
  it('drops the time of day for a date-only field', () => {
    expect(layerValueFor('2026-03-02T09:30', due)).toBe('2026-03-02');
    expect(layerValueFor('2026-03-02T09:30+01:00', due)).toBe('2026-03-02');
    expect(layerValueFor('2026-03-02', due)).toBe('2026-03-02');
  });

  it('keeps a range of days and folds a range within one day to a single date', () => {
    expect(layerValueFor({ start: '2026-03-02T22:00', end: '2026-03-04T01:00' }, due)).toEqual({ start: '2026-03-02', end: '2026-03-04' });
    expect(layerValueFor({ start: '2026-03-02T09:00', end: '2026-03-02T10:30' }, due)).toBe('2026-03-02');
    expect(layerValueFor({ start: '2026-03-02', end: '2026-03-05' }, due)).toEqual({ start: '2026-03-02', end: '2026-03-05' });
    expect(layerValueFor({ start: '2026-03-02' }, due)).toBe('2026-03-02');
  });

  it('keeps the value as it is for a field with times, a date alone staying all-day', () => {
    expect(layerValueFor('2026-03-02', start)).toBe('2026-03-02');
    expect(layerValueFor({ start: '2026-03-02', end: '2026-03-03' }, start)).toEqual({ start: '2026-03-02', end: '2026-03-03' });
    expect(layerValueFor({ start: '2026-03-02T09:00', end: '2026-03-02T10:30' }, start)).toEqual({ start: '2026-03-02T09:00', end: '2026-03-02T10:30' });
  });

  it('writes nothing for an empty cell', () => {
    expect(layerValueFor(null, due)).toBeNull();
    expect(layerValueFor('', start)).toBeNull();
  });
});

describe('a layer move', () => {
  it('gives the target the value in its shape and clears the source', () => {
    const r = row({ f_start: '2026-03-02T09:00', f_due: '2026-04-01' });
    expect(layerMoveCells(r, start, due)).toEqual({ f_due: '2026-03-02', f_start: null });
    expect(layerMoveCells(r, due, start)).toEqual({ f_start: '2026-04-01', f_due: null });
  });

  it('takes a value already placed on the day of a drop', () => {
    const r = row({ f_start: '2026-03-02T09:00' });
    expect(layerMoveCells(r, start, due, '2026-03-10T09:00')).toEqual({ f_due: '2026-03-10', f_start: null });
  });

  it('is refused by read-only and computed fields, on either side, with the reason', () => {
    expect(layerMoveRefusal(due, start)).toBeNull();
    expect(layerMoveRefusal(due, locked)).toBe('Signed is read-only');
    expect(layerMoveRefusal(locked, due)).toBe('Signed is read-only');
    expect(layerMoveRefusal(due, formula)).toBe('Deadline is computed');
    expect(layerMoveRefusal(due, due)).toBe('Already in Due');
    expect(layerRefusal(due)).toBeNull();
  });

  it('knows when a row has a date to move', () => {
    expect(hasLayerValue(row({ f_due: '2026-03-02' }), due)).toBe(true);
    expect(hasLayerValue(row({ f_due: null }), due)).toBe(false);
    expect(hasLayerValue(row({}), due)).toBe(false);
  });

  it('names the other layer only when there are exactly two', () => {
    expect(otherLayer(2, 0)).toBe(1);
    expect(otherLayer(2, 1)).toBe(0);
    expect(otherLayer(1, 0)).toBeNull();
    expect(otherLayer(3, 0)).toBeNull();
  });
});

describe('the event menu', () => {
  const ctx = { layers: [due, start, locked], onOpen: vi.fn(), onMove: vi.fn() };

  it('offers Open and a move to every other layer, off with the reason where refused', () => {
    const entries = layerMenuEntries(row({ f_due: '2026-03-02' }), 0, ctx);
    expect(entries.map((e) => [e.label, e.disabled ?? false, e.hint])).toEqual([
      ['Open', false, undefined],
      ['Move to Start', false, undefined],
      ['Move to Signed', true, 'Signed is read-only'],
    ]);
    expect(entries[1]?.heading).toBe('Layer');
    entries[1]?.onSelect();
    expect(ctx.onMove).toHaveBeenCalledWith(expect.objectContaining({ id: 'r1' }), 0, 1);
  });

  it('has nothing to move for a row without a date in its layer', () => {
    const entries = layerMenuEntries(row({}), 0, ctx);
    expect(entries[1]).toMatchObject({ disabled: true, hint: 'No Due date' });
  });
});
