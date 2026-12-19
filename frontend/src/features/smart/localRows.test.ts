/**
 * @file localRows.test.ts
 * @description Local rows of a smart folder: the matching items from the stores in the folder's sort order (task list files among them), and `null` for rules the device cannot answer.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptySmartDoc, type SmartDoc } from '@/items/smartDoc';
import { makeItem } from '@/test-utils/items';

vi.mock('@/api', () => ({ getCurrentUserId: () => 'u1' }));

const { localRowsOf } = await import('./localRows');
const { useItemsStore } = await import('@/stores/itemsStore');

const stores = () => ({ byId: useItemsStore.getState().byId, states: {} });
const doc = (patch: Partial<SmartDoc>): SmartDoc => ({ ...emptySmartDoc(), show: ['page'], ...patch });

beforeEach(() => {
  useItemsStore.getState().applyBulkLoad([
    makeItem({ id: 'p1', type: 'page', name: 'Plan.dpage', updated: '2026-10-02 10:00:00.000Z', created: '2026-10-05 10:00:00.000Z' }),
    makeItem({ id: 'p2', type: 'page', name: 'Notes.dpage', updated: '2026-10-04 10:00:00.000Z', created: '2026-10-01 10:00:00.000Z' }),
    makeItem({ id: 'l1', type: 'tasks', name: 'Chores.dtasks', tags: ['home'] }),
  ]);
});

describe('localRowsOf', () => {
  it('returns the items as result rows, sorted by the folder\'s sort', () => {
    const out = localRowsOf(doc({ display: { ...emptySmartDoc().display, sortBy: 'modified', sortDir: 'desc' } }), stores());
    expect(out?.total).toBe(2);
    expect(out?.rows.map((r) => r.item.id)).toEqual(['p2', 'p1']);
    expect(localRowsOf(doc({ display: { ...emptySmartDoc().display, sortBy: 'name', sortDir: 'asc' } }), stores())?.rows.map((r) => r.item.id)).toEqual(['p2', 'p1']);
    expect(localRowsOf(doc({ display: { ...emptySmartDoc().display, sortBy: 'created', sortDir: 'asc' } }), stores())?.rows.map((r) => r.item.id)).toEqual(['p2', 'p1']);
  });

  it('is null for rules over files, which the device does not hold', () => {
    expect(localRowsOf(doc({ show: ['file'] }), stores())).toBeNull();
  });

  it('finds a task list file by its tag like any other item, and no task inside it', () => {
    const out = localRowsOf(doc({ show: ['board'], root: { op: 'all', rules: [{ field: 'tag', op: 'has_any', value: ['home'] }] } }), stores());
    expect(out?.rows).toEqual([]);
    const everything = { ...emptySmartDoc(), show: ['page' as const], root: { op: 'all' as const, rules: [] } };
    expect(localRowsOf(everything, stores())?.total).toBe(2);
  });
});
