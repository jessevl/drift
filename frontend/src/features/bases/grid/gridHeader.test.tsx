/**
 * @file gridHeader.test.tsx
 * @description The grid's column headers: a click selects the column, a double click opens the field in the side panel, the chevron, a right click, Shift+F10 and the Menu key open the small field menu, and the column whose field is open in the panel is marked as the current one.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { newViewDef, readBaseDoc } from '@/items/bases/types';
import { useBaseRecordStore } from '@/stores/baseRecordStore';
import { buildColumns } from './columns';
import { GridHeader } from './GridHeader';

const doc = readBaseDoc(
  JSON.stringify({
    primaryField: 'f_name',
    fields: { f_name: { id: 'f_name', name: 'Name', type: 'text' }, f_amt: { id: 'f_amt', name: 'Amount', type: 'number', description: 'Before tax' } },
    fieldOrder: ['f_name', 'f_amt'],
  }),
);

function setup() {
  const view = newViewDef('v1', 'Grid');
  const columns = buildColumns(doc, view, [doc.fields.f_name, doc.fields.f_amt].flatMap((f) => (f ? [f] : [])));
  const props = { onSelectColumn: vi.fn(), onFieldMenu: vi.fn(), onEditField: vi.fn(), onAddField: vi.fn(), onResizeStart: vi.fn(), onMoveField: vi.fn() };
  render(<GridHeader doc={doc} columns={columns} height={36} total={600} range={null} readOnly={false} scrolledX={false} {...props} />);
  return props;
}

describe('GridHeader', () => {
  beforeEach(() => {
    useBaseRecordStore.getState().release('b1');
    useBaseRecordStore.getState().publish('b1', []);
  });

  it('selects the column on a click and opens the field in the panel on a double click', () => {
    const p = setup();
    const header = screen.getByRole('button', { name: 'Amount column' });
    fireEvent.click(header, { detail: 1 });
    expect(p.onSelectColumn).toHaveBeenCalledWith(1, false);
    fireEvent.click(header, { detail: 2 });
    expect(p.onEditField).toHaveBeenCalledWith(doc.fields.f_amt);
    expect(header).toHaveAttribute('title', 'Number · Before tax');
  });

  it('opens the small menu from the chevron, a right click, Shift+F10 and the Menu key', () => {
    const p = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Amount menu' }));
    fireEvent.contextMenu(screen.getAllByRole('columnheader')[2] as HTMLElement, { clientX: 40, clientY: 50 });
    const header = screen.getByRole('button', { name: 'Amount column' });
    fireEvent.keyDown(header, { key: 'F10', shiftKey: true });
    fireEvent.keyDown(header, { key: 'ContextMenu' });
    expect(p.onFieldMenu).toHaveBeenCalledTimes(4);
    expect(p.onFieldMenu.mock.calls[1]).toEqual([doc.fields.f_amt, { x: 40, y: 50 }]);
    expect(p.onFieldMenu.mock.calls.every((call) => call[0] === doc.fields.f_amt)).toBe(true);
  });

  it('marks the column of the field open in the side panel', () => {
    setup();
    expect(screen.queryByTestId('column-current')).toBeNull();
    act(() => useBaseRecordStore.getState().openField({ kind: 'field', id: 'f_amt' }));
    const current = screen.getAllByRole('columnheader').find((h) => h.getAttribute('aria-current') === 'true');
    expect(current?.getAttribute('data-field-id')).toBe('f_amt');
    expect(screen.getByTestId('column-current')).toBeInTheDocument();
    act(() => useBaseRecordStore.getState().closeField());
    expect(screen.queryByTestId('column-current')).toBeNull();
  });

  it('opens the new-field form from + Field', () => {
    const p = setup();
    fireEvent.click(screen.getByTestId('add-field-header'));
    expect(p.onAddField).toHaveBeenCalledOnce();
  });
});
