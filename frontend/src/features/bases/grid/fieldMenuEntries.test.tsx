/**
 * @file fieldMenuEntries.test.tsx
 * @description Tests the small field menu of a column header: the quick row of sorts, Filter and Hide, then Edit field, Rename, freeze and wrap, insert and duplicate, and Delete field last; the primary field cannot be hidden, unfrozen or deleted; a read-only base offers only sorting and filtering.
 * Used by: Vitest.
 */
import { describe, expect, it, vi } from 'vitest';
import type { FieldDef } from '@/items/bases/types';
import { fieldMenuEntries, type FieldMenuContext } from './fieldMenuEntries';

const field: FieldDef = { id: 'f_amt', name: 'Amount', type: 'number', config: {} };

function context(over: Partial<FieldMenuContext> = {}): FieldMenuContext {
  return {
    field,
    primary: false,
    readOnly: false,
    pinned: false,
    wrap: false,
    onEdit: vi.fn(),
    onRename: vi.fn(),
    onSort: vi.fn(),
    onFilter: vi.fn(),
    onHide: vi.fn(),
    onPin: vi.fn(),
    onWrap: vi.fn(),
    onInsert: vi.fn(),
    onDuplicate: vi.fn(),
    onDelete: vi.fn(),
    ...over,
  };
}

describe('fieldMenuEntries', () => {
  it('has the sorts, Filter and Hide as the quick row and Delete field last, in coral', () => {
    const entries = fieldMenuEntries(context());
    expect(entries.filter((e) => e.quick).map((e) => e.id)).toEqual(['sort-asc', 'sort-desc', 'filter', 'hide']);
    expect(entries.filter((e) => !e.quick).map((e) => e.label)).toEqual(['Edit field…', 'Rename', 'Freeze column', 'Wrap text', 'Insert left', 'Insert right', 'Duplicate field', 'Delete field']);
    expect(entries.at(-1)).toMatchObject({ id: 'delete', danger: true });
    // The shared grammar keeps the list at eleven rows or fewer.
    expect(entries.filter((e) => !e.quick).length).toBeLessThanOrEqual(11);
  });

  it('runs each entry', () => {
    const ctx = context({ pinned: true, wrap: true });
    const run = (id: string) => fieldMenuEntries(ctx).find((e) => e.id === id)?.onSelect();
    run('sort-asc');
    run('sort-desc');
    expect(ctx.onSort).toHaveBeenNthCalledWith(1, 'asc');
    expect(ctx.onSort).toHaveBeenNthCalledWith(2, 'desc');
    run('filter');
    run('hide');
    run('edit');
    run('rename');
    expect([ctx.onFilter, ctx.onHide, ctx.onEdit, ctx.onRename].every((f) => vi.mocked(f).mock.calls.length === 1)).toBe(true);
    expect(fieldMenuEntries(ctx).find((e) => e.id === 'pin')?.label).toBe('Unfreeze column');
    run('pin');
    expect(ctx.onPin).toHaveBeenCalledWith(false);
    expect(fieldMenuEntries(ctx).find((e) => e.id === 'wrap')?.toggle).toEqual({ on: true });
    run('wrap');
    expect(ctx.onWrap).toHaveBeenCalledWith(false);
    run('insert-left');
    run('insert-right');
    expect(ctx.onInsert).toHaveBeenNthCalledWith(1, 'left');
    expect(ctx.onInsert).toHaveBeenNthCalledWith(2, 'right');
    run('duplicate');
    run('delete');
    expect(ctx.onDuplicate).toHaveBeenCalledOnce();
    expect(ctx.onDelete).toHaveBeenCalledOnce();
    // Rename swaps the menu for a name field, so it keeps the menu open.
    expect(fieldMenuEntries(ctx).find((e) => e.id === 'rename')?.keepOpen).toBe(true);
  });

  it('keeps the primary field shown, frozen and alive', () => {
    const entries = fieldMenuEntries(context({ primary: true }));
    for (const id of ['hide', 'pin', 'delete']) expect(entries.find((e) => e.id === id)?.disabled).toBe(true);
    expect(entries.find((e) => e.id === 'edit')?.disabled).toBeFalsy();
  });

  it('offers only sorting and filtering on a read-only base', () => {
    expect(fieldMenuEntries(context({ readOnly: true })).map((e) => e.id)).toEqual(['sort-asc', 'sort-desc', 'filter']);
  });
});
