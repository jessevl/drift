/**
 * @file FieldPanel.test.tsx
 * @description The field in the side panel: a number field's sections (name and description, type with its icon, the number format, read-only, Delete field), a select field's option manager, a formula's editor saved with "Save field settings", renaming, Esc and the back arrow returning to the record, deleting, and the new-field form creating a field in its place and opening it.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readBaseDoc, type BaseDoc } from '@/items/bases/types';
import type { OpenField } from '@/stores/baseRecordStore';

vi.mock('@/sync/adapter', () => ({ offlineUpdateItem: vi.fn(() => Promise.resolve()) }));
vi.mock('@/stores/undoLog', () => ({ readUndoLog: vi.fn(() => Promise.resolve(null)), writeUndoLog: vi.fn(() => Promise.resolve()) }));
vi.mock('@/sync/bases/baseRows', () => ({ readCellClocks: vi.fn(() => Promise.resolve({})) }));
vi.mock('@/api/baseRowsApi', () => ({ aggregateRows: vi.fn(() => Promise.resolve({ groups: [] })) }));
vi.mock('@/api/baseFieldsApi', () => ({ convertField: vi.fn(() => new Promise(() => undefined)), rewriteOption: vi.fn() }));

const { FieldPanel } = await import('./FieldPanel');
const { useBaseDocStore } = await import('@/stores/baseDocStore');
const { useBaseRecordStore } = await import('@/stores/baseRecordStore');

const BASE = 'b1';
const docJson = {
  primaryField: 'f_name',
  fields: {
    f_name: { id: 'f_name', name: 'Name', type: 'text' },
    f_amt: { id: 'f_amt', name: 'Amount', type: 'number', config: { format: 'currency', currency: 'EUR' } },
    f_cat: { id: 'f_cat', name: 'Category', type: 'select', config: { options: [{ id: 'o1', name: 'Rent', color: 'blue' }, { id: 'o2', name: 'Food', color: 'green' }] } },
    f_tax: { id: 'f_tax', name: 'Tax', type: 'formula', config: { expression: '{f_amt} * 0.1' } },
  },
  fieldOrder: ['f_name', 'f_amt', 'f_cat', 'f_tax'],
};

const live = (): BaseDoc => useBaseDocStore.getState().docs[BASE] ?? readBaseDoc(null);

function show(open: OpenField) {
  useBaseRecordStore.getState().openField(open);
  return render(<FieldPanel baseId={BASE} baseName="Budget" workspace="w" doc={live()} open={open} />);
}

describe('FieldPanel', () => {
  beforeEach(() => {
    useBaseDocStore.setState({ docs: { [BASE]: readBaseDoc(JSON.stringify(docJson)) } });
    useBaseRecordStore.getState().release(BASE);
    useBaseRecordStore.getState().publish(BASE, []);
  });

  it('shows a number field as one scroll of sections, with its type icon and the number format', () => {
    show({ kind: 'field', id: 'f_amt' });
    expect(screen.getByTestId('field-panel-title')).toHaveTextContent('Amount');
    expect(screen.getByText('Budget')).toBeInTheDocument();
    const names = screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'));
    expect(names).toEqual(['Name and description', 'Type', 'Settings', 'Editing']);
    const type = screen.getByRole('combobox', { name: 'Field type' });
    expect(type).toHaveTextContent('Number');
    expect(type.querySelector('svg')).not.toBeNull();
    expect(within(screen.getByRole('region', { name: 'Settings' })).getByTestId('number-preview').textContent).toContain('€');
    expect(screen.getByRole('checkbox', { name: /^Read-only field$/ })).not.toBeChecked();
    expect(screen.getByTestId('delete-field')).toHaveTextContent('Delete field');
    expect(screen.queryByRole('tab')).toBeNull();
  });

  it('renames and describes the field, and makes it read-only', () => {
    show({ kind: 'field', id: 'f_amt' });
    const name = screen.getByRole('textbox', { name: 'Field name' });
    fireEvent.change(name, { target: { value: 'Cost' } });
    fireEvent.blur(name);
    expect(live().fields.f_amt?.name).toBe('Cost');
    const description = screen.getByRole('textbox', { name: 'Field description' });
    fireEvent.change(description, { target: { value: 'Before tax' } });
    fireEvent.blur(description);
    expect(live().fields.f_amt?.description).toBe('Before tax');
    fireEvent.click(screen.getByRole('checkbox', { name: /^Read-only field$/ }));
    expect(live().fields.f_amt?.readOnly).toBe(true);
  });

  it('manages the options of a select field', () => {
    show({ kind: 'field', id: 'f_cat' });
    const options = screen.getByRole('region', { name: 'Options' });
    expect(within(options).getByDisplayValue('Rent')).toBeInTheDocument();
    expect(within(options).getByDisplayValue('Food')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Settings' })).toBeNull();
  });

  it('edits a formula with its preview and result type, saved with Save field settings', () => {
    show({ kind: 'field', id: 'f_tax' });
    const section = screen.getByRole('region', { name: 'Formula' });
    expect(within(section).getByTestId('formula-editor')).toBeInTheDocument();
    expect(within(section).getByTestId('computed-result-type')).toHaveTextContent('a number');
    const save = within(section).getByTestId('save-field-config');
    expect(save).toBeDisabled();
    const box = within(section).getByRole('textbox', { name: 'Formula' });
    fireEvent.change(box, { target: { value: '{Amount} * 0.2', selectionStart: 14 } });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    expect(live().fields.f_tax?.config.expression).toBe('{f_amt} * 0.2');
  });

  it('returns to the open record with Esc or the back arrow', () => {
    useBaseRecordStore.getState().open('r1');
    show({ kind: 'field', id: 'f_amt' });
    expect(screen.getByRole('button', { name: 'Back to the record' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useBaseRecordStore.getState()).toMatchObject({ field: null, openRowId: 'r1' });
    useBaseRecordStore.getState().openField({ kind: 'field', id: 'f_amt' });
    fireEvent.click(screen.getByRole('button', { name: 'Back to the record' }));
    expect(useBaseRecordStore.getState().field).toBeNull();
  });

  it('leaves Esc to a text field that has the focus', () => {
    show({ kind: 'field', id: 'f_amt' });
    const name = screen.getByRole('textbox', { name: 'Field name' });
    name.focus();
    fireEvent.keyDown(name, { key: 'Escape' });
    expect(useBaseRecordStore.getState().field).not.toBeNull();
  });

  it('deletes the field and goes back', () => {
    show({ kind: 'field', id: 'f_amt' });
    fireEvent.click(screen.getByTestId('delete-field'));
    expect(live().fields.f_amt?.deleted).toBe(true);
    expect(useBaseRecordStore.getState().field).toBeNull();
  });

  it('keeps the primary field: its type is fixed and it has no Delete', () => {
    show({ kind: 'field', id: 'f_name' });
    expect(screen.getByRole('combobox', { name: 'Field type' })).toBeDisabled();
    expect(screen.queryByTestId('delete-field')).toBeNull();
  });

  it('creates a new field to the left of a column and opens it', () => {
    show({ kind: 'new', place: { next: 'f_cat', side: 'left' } });
    expect(screen.getByTestId('field-panel-title')).toHaveTextContent('New field');
    expect(screen.getByText('The new field goes to the left of Category.')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'Field name' }), { target: { value: 'Paid' } });
    fireEvent.click(screen.getByRole('combobox', { name: 'Field type' }));
    fireEvent.click(screen.getByRole('option', { name: 'Checkbox' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create field' }));
    const made = Object.values(live().fields).find((f) => f.name === 'Paid');
    expect(made?.type).toBe('checkbox');
    expect(live().fieldOrder.indexOf(made?.id ?? '')).toBe(live().fieldOrder.indexOf('f_cat') - 1);
    expect(useBaseRecordStore.getState().field).toEqual({ kind: 'field', id: made?.id });
  });

  it('does not create a formula field until its expression is valid', () => {
    show({ kind: 'new' });
    fireEvent.click(screen.getByRole('combobox', { name: 'Field type' }));
    fireEvent.click(screen.getByRole('option', { name: 'Formula' }));
    expect(screen.getByRole('region', { name: 'Formula' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create field' })).toBeDisabled();
  });
});
