/**
 * @file findBar.test.tsx
 * @description The find bar: "n of m", Enter moves to the next match, and Replace all writes one change set (one undo step) over the text cells only.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { BaseRow, FieldDef } from '@/items/bases/types';
import { FindBar } from './FindBar';
import { findMatches } from './find';
import type { RowActions } from './useRowActions';

const fields: FieldDef[] = [
  { id: 'f_name', name: 'Name', type: 'text', config: {} },
  { id: 'f_qty', name: 'Qty', type: 'number', config: {} },
];
const row = (i: number, data: Record<string, unknown>): BaseRow => ({ id: `r${i}`, base: 'b', workspace: 'w', order: `${i}`, parentRow: '', data, calc: {}, hlc: {}, seq: i, created: '', updated: '', createdBy: '', updatedBy: '', deleted: '' });
const rows = [row(0, { f_name: 'red 1', f_qty: 1 }), row(1, { f_name: 'blue' }), row(2, { f_name: 'Red 2', f_qty: 11 })];

describe('FindBar', () => {
  it('counts matches, steps with Enter and replaces all in one write', () => {
    const setCells = vi.fn();
    const actions = { setCells } as unknown as RowActions;
    const onGo = vi.fn();
    const matches = findMatches(rows, fields, 'red');
    render(<FindBar rows={rows} fields={fields} byId={new Map(rows.map((r) => [r.id, r]))} actions={actions} readOnly={false} query="red" onQuery={() => undefined} scope="" onScope={() => undefined} matches={matches} focus={{ row: 0, col: 0 }} onGo={onGo} onClose={() => undefined} />);
    expect(screen.getByTestId('find-count').textContent).toBe('1 of 2');
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Find' }), { key: 'Enter' });
    expect(onGo).toHaveBeenCalledWith({ row: 2, col: 0 });
    fireEvent.click(screen.getByRole('button', { name: 'Replace…' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Replace with' }), { target: { value: 'green' } });
    fireEvent.click(screen.getByTestId('replace-all'));
    expect(setCells).toHaveBeenCalledTimes(1);
    expect(setCells.mock.calls[0]?.[0]).toEqual({ r0: { f_name: 'green 1' }, r2: { f_name: 'green 2' } });
    expect(setCells.mock.calls[0]?.[2]).toBe('Replace all');
  });
});
