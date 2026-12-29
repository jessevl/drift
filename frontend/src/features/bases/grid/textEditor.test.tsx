/**
 * @file textEditor.test.tsx
 * @description The grid's typed editor: a value typed into a selected cell (the first key opens the editor and seeds it) is saved by Enter, Tab, a blur and a click on another cell (unmount), even when it is that one key; opened by typing, an arrow saves too; an untouched cell is not written.
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { CellValue, FieldDef } from '@/items/bases/types';
import { CellEditor } from './CellEditor';

const qty: FieldDef = { id: 'f_qty', name: 'Qty', type: 'number', config: {} };
const name: FieldDef = { id: 'f_name', name: 'Name', type: 'text', config: {} };

function open(field: FieldDef, value: CellValue, seed?: string) {
  const onCommit = vi.fn();
  const onCancel = vi.fn();
  const view = render(<CellEditor field={field} value={value} seed={seed} onCommit={onCommit} onCancel={onCancel} />);
  return { onCommit, onCancel, view, input: screen.getByLabelText(field.name) };
}

describe('the typed editor', () => {
  it('saves a one-key value on Tab', () => {
    const { onCommit, input } = open(qty, null, '7');
    fireEvent.keyDown(input, { key: 'Tab' });
    expect(onCommit).toHaveBeenCalledWith(7);
  });

  it('saves a one-key value on Enter and on blur', () => {
    const enter = open(qty, 3, '7');
    fireEvent.keyDown(enter.input, { key: 'Enter' });
    expect(enter.onCommit).toHaveBeenCalledWith(7);
    enter.view.unmount();
    const blur = open(name, 'Old', 'x');
    fireEvent.blur(blur.input);
    expect(blur.onCommit).toHaveBeenCalledWith('x');
  });

  it('saves a one-key value when a click on another cell unmounts it', () => {
    const { onCommit, view } = open(qty, null, '7');
    view.unmount();
    expect(onCommit).toHaveBeenCalledWith(7);
  });

  it('saves a longer value on Tab', () => {
    const { onCommit, input } = open(qty, null, '4');
    fireEvent.change(input, { target: { value: '42' } });
    fireEvent.keyDown(input, { key: 'Tab' });
    expect(onCommit).toHaveBeenCalledWith(42);
  });

  it('saves on an arrow when it was opened by typing, and leaves the arrow to the caret otherwise', () => {
    const typed = open(qty, null, '2');
    fireEvent.keyDown(typed.input, { key: 'ArrowRight' });
    expect(typed.onCommit).toHaveBeenCalledWith(2);
    typed.view.unmount();
    const opened = open(name, 'Old');
    fireEvent.change(opened.input, { target: { value: 'Older' } });
    fireEvent.keyDown(opened.input, { key: 'ArrowLeft' });
    expect(opened.onCommit).not.toHaveBeenCalled();
  });

  it('writes nothing when the cell is left as it was', () => {
    const opened = open(qty, 5);
    fireEvent.keyDown(opened.input, { key: 'Tab' });
    expect(opened.onCommit).not.toHaveBeenCalled();
    opened.view.unmount();
    const retyped = open(qty, 5, '5');
    fireEvent.keyDown(retyped.input, { key: 'Enter' });
    expect(retyped.onCommit).not.toHaveBeenCalled();
  });
});
