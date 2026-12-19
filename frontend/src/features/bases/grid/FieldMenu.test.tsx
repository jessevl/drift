/**
 * @file FieldMenu.test.tsx
 * @description The small field menu as people meet it: a menu with the quick row and Edit field, Rename swapping the list for a name field that renames on Enter, and a chosen entry closing the menu.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { FieldDef } from '@/items/bases/types';
import { FieldMenu } from './FieldMenu';
import type { FieldMenuContext } from './fieldMenuEntries';

const field: FieldDef = { id: 'f_amt', name: 'Amount', type: 'number', config: {} };

function setup() {
  const context: Omit<FieldMenuContext, 'onRename'> = { field, primary: false, readOnly: false, pinned: false, wrap: false, onEdit: vi.fn(), onSort: vi.fn(), onFilter: vi.fn(), onHide: vi.fn(), onPin: vi.fn(), onWrap: vi.fn(), onInsert: vi.fn(), onDuplicate: vi.fn(), onDelete: vi.fn() };
  const onRename = vi.fn();
  const onClose = vi.fn();
  render(<FieldMenu anchor={{ x: 10, y: 10 }} context={context} onRename={onRename} onClose={onClose} />);
  return { context, onRename, onClose };
}

describe('FieldMenu', () => {
  it('is a menu that opens the field in the panel and closes', () => {
    const { context, onClose } = setup();
    const menu = screen.getByRole('menu', { name: 'Amount field' });
    expect(menu).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit field…' }));
    expect(context.onEdit).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('renames in a small name field', () => {
    const { onRename, onClose } = setup();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
    const input = screen.getByRole('textbox', { name: 'Field name' });
    expect(input).toHaveValue('Amount');
    fireEvent.change(input, { target: { value: 'Cost' } });
    fireEvent.submit(input);
    expect(onRename).toHaveBeenCalledWith('Cost');
    expect(onClose).toHaveBeenCalledOnce();
  });
});
