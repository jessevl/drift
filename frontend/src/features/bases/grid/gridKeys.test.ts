/**
 * @file gridKeys.test.ts
 * @description The grid's keyboard around editing and the last cell: Tab on the last cell of the last row adds a row (also from an open editor), Tab elsewhere steps, and an arrow steps out of an editor only when the editor prevented it (one opened by typing).
 */
import type { KeyboardEvent } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { BaseRow, FieldDef } from '@/items/bases/types';
import { onGridKey, type KeyContext } from './gridKeys';
import { single, type Selection } from './selection';
import type { RowActions } from './useRowActions';

const fields: FieldDef[] = [
  { id: 'f_name', name: 'Name', type: 'text', config: {} },
  { id: 'f_qty', name: 'Qty', type: 'number', config: {} },
];
const row = (i: number): BaseRow => ({
  id: `row${String(i).padStart(12, '0')}`, base: 'b', workspace: 'w', order: `V${i}`, parentRow: '', data: {}, calc: {}, hlc: {}, seq: i,
  created: '', updated: '', createdBy: '', updatedBy: '', deleted: '',
});
const rows = [row(0), row(1)];

function context(sel: Selection, overrides: Partial<KeyContext> = {}): KeyContext {
  return {
    sel, editing: null, rows, fields, byId: new Map(rows.map((r) => [r.id, r])), readOnly: false, actions: {} as RowActions, page: 10,
    select: vi.fn(), clear: vi.fn(), startEdit: vi.fn(), stopEdit: vi.fn(), appendRow: vi.fn(), focusGrid: vi.fn(), openRowMenu: vi.fn(), openFind: vi.fn(),
    ...overrides,
  };
}

function key(name: string, options: { shift?: boolean; prevented?: boolean } = {}): KeyboardEvent<HTMLElement> {
  const event = { key: name, shiftKey: options.shift === true, metaKey: false, ctrlKey: false, altKey: false, defaultPrevented: options.prevented === true, preventDefault: vi.fn() };
  return event as unknown as KeyboardEvent<HTMLElement>;
}

const flush = () => new Promise<void>((resolve) => queueMicrotask(resolve));

describe('the grid keyboard at the last cell and in editors', () => {
  it('adds a row on Tab from the last cell of the last row', () => {
    const k = context(single(1, 1));
    onGridKey(key('Tab'), k);
    expect(k.appendRow).toHaveBeenCalledWith(0);
    expect(k.select).not.toHaveBeenCalled();
  });

  it('steps on Tab elsewhere, and Shift+Tab on the last cell steps back', () => {
    const k = context(single(0, 1));
    onGridKey(key('Tab'), k);
    expect(k.select).toHaveBeenCalledWith(single(1, 0));
    const back = context(single(1, 1));
    onGridKey(key('Tab', { shift: true }), back);
    expect(back.appendRow).not.toHaveBeenCalled();
    expect(back.select).toHaveBeenCalledWith(single(1, 0));
  });

  it('adds no row where the grid cannot add one', () => {
    const k = context(single(1, 1), { appendRow: undefined });
    onGridKey(key('Tab'), k);
    expect(k.select).toHaveBeenCalled();
  });

  it('adds a row on Tab from an editor on the last cell, after the editor closes', async () => {
    const k = context(single(1, 1), { editing: { row: 1, col: 1, seed: '2' } });
    onGridKey(key('Tab'), k);
    await flush();
    expect(k.stopEdit).toHaveBeenCalled();
    expect(k.appendRow).toHaveBeenCalledWith(0);
  });

  it('steps on an arrow from an editor only when the editor prevented it', async () => {
    const typed = context(single(0, 0), { editing: { row: 0, col: 0, seed: 'a' } });
    onGridKey(key('ArrowDown', { prevented: true }), typed);
    await flush();
    expect(typed.select).toHaveBeenCalledWith(single(1, 0));
    const caret = context(single(0, 0), { editing: { row: 0, col: 0 } });
    onGridKey(key('ArrowRight'), caret);
    await flush();
    expect(caret.select).not.toHaveBeenCalled();
    expect(caret.stopEdit).not.toHaveBeenCalled();
  });
});
