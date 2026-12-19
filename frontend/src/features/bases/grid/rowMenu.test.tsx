/**
 * @file rowMenu.test.tsx
 * @description Tests the base row menu model: the quick row, the sub-row entries only in a tree, a read-only base offering no edits, and Delete last.
 * Used by: Vitest.
 */
import { describe, expect, it, vi } from 'vitest';
import type { BaseRow, FieldDef } from '@/items/bases/types';
import { rowMenuEntries, type RowMenuContext } from './rowMenu';

const field = (id: string, type: FieldDef['type'] = 'text'): FieldDef => ({ id, name: id, type, config: {} });
const row = (id: string, data: BaseRow['data']): BaseRow => ({ id, data, calc: {} }) as BaseRow;

function context(over: Partial<RowMenuContext> = {}): RowMenuContext {
  return {
    rows: [],
    fields: [field('a'), field('n', 'number')],
    actions: { addRow: vi.fn(), deleteRows: vi.fn() } as unknown as RowMenuContext['actions'],
    readOnly: false,
    onExpand: vi.fn(),
    copyText: vi.fn(),
    ...over,
  };
}

describe('rowMenuEntries', () => {
  it('leads with Open, Copy and Duplicate as the quick row, and ends with Delete', () => {
    const ctx = context();
    const entries = rowMenuEntries([row('r1', { a: 'Rent', n: 900 })], ctx);
    expect(entries.filter((e) => e.quick).map((e) => e.id)).toEqual(['open', 'copy', 'duplicate']);
    expect(entries[entries.length - 1]?.id).toBe('delete');
    expect(entries[entries.length - 1]?.danger).toBe(true);
  });

  it('copies the row as tab separated text and opens it', () => {
    const ctx = context();
    const entries = rowMenuEntries([row('r1', { a: 'Rent', n: 900 })], ctx);
    entries.find((e) => e.id === 'copy')?.onSelect();
    expect(ctx.copyText).toHaveBeenCalledWith('Rent\t900');
    entries.find((e) => e.id === 'open')?.onSelect();
    expect(ctx.onExpand).toHaveBeenCalledWith('r1');
  });

  it('duplicates into a new row without computed fields, and deletes the selection', () => {
    const ctx = context({ fields: [field('a'), field('f', 'formula')] });
    const entries = rowMenuEntries([row('r1', { a: 'Rent', f: 3 }), row('r2', { a: 'Food' })], ctx);
    entries.find((e) => e.id === 'duplicate')?.onSelect();
    expect(ctx.actions.addRow).toHaveBeenNthCalledWith(1, { a: 'Rent' });
    expect(ctx.actions.addRow).toHaveBeenNthCalledWith(2, { a: 'Food' });
    expect(entries.find((e) => e.id === 'open')).toBeUndefined();
    entries.find((e) => e.id === 'delete')?.onSelect();
    expect(ctx.actions.deleteRows).toHaveBeenCalledWith(['r1', 'r2']);
    expect(entries.find((e) => e.id === 'delete')?.label).toBe('Delete 2 records');
  });

  it('offers sub-row entries only in a tree, and Move to the top level only for a nested row', () => {
    const onAddChild = vi.fn();
    const flat = rowMenuEntries([row('r1', {})], context()).map((e) => e.id);
    expect(flat).not.toContain('sub-row');
    const top = rowMenuEntries([row('r1', {})], context({ tree: { depth: 0, onAddChild, onOutdent: vi.fn() } }));
    expect(top.map((e) => e.id)).toContain('sub-row');
    expect(top.map((e) => e.id)).not.toContain('outdent');
    top.find((e) => e.id === 'sub-row')?.onSelect();
    expect(onAddChild).toHaveBeenCalledWith('r1');
    const nested = rowMenuEntries([row('r1', {})], context({ tree: { depth: 1, onAddChild, onOutdent: vi.fn() } }));
    expect(nested.map((e) => e.id)).toContain('outdent');
  });

  it('offers no edits in a read-only base', () => {
    const ids = rowMenuEntries([row('r1', {})], context({ readOnly: true })).map((e) => e.id);
    expect(ids).toEqual(['open', 'copy']);
  });

  it('offers Create task for one record when the grid can make one', () => {
    const onCreateTask = vi.fn();
    const entries = rowMenuEntries([row('r1', { a: 'Rent' })], context({ onCreateTask }));
    entries.find((e) => e.id === 'task')?.onSelect();
    expect(onCreateTask).toHaveBeenCalledWith('r1');
    expect(rowMenuEntries([row('r1', {}), row('r2', {})], context({ onCreateTask })).some((e) => e.id === 'task')).toBe(false);
    expect(rowMenuEntries([row('r1', {})], context({ onCreateTask, readOnly: true })).some((e) => e.id === 'task')).toBe(false);
  });
});
