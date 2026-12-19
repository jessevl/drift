/**
 * @file fieldIcons.test.tsx
 * @description Every field type has an icon, every type a person can choose shows it in the type picker, and the type label counts a choice field's options.
 * Used by: Vitest.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { FieldDef, FieldType } from '@/items/bases/types';
import { FieldTypeIcon } from './fieldIcons';
import { fieldTypeLabel } from './fieldLabels';
import { ADDABLE_FIELD_TYPES } from './docOps';
import { FieldTypeSelect } from './FieldTypeSelect';
import { IMPORT_TYPES } from './transfer/convert';

const field = (type: FieldType, config: FieldDef['config'] = {}): FieldDef => ({ id: 'f', name: 'F', type, config });

describe('FieldTypeIcon', () => {
  it('draws an icon for each of the field types, a different one for text and number', () => {
    const types: FieldType[] = ['text', 'longText', 'number', 'checkbox', 'select', 'multiSelect', 'status', 'date', 'rating', 'progress', 'url', 'email', 'phone', 'member', 'attachment', 'relation', 'lookup', 'rollup', 'formula', 'autoNumber', 'createdTime', 'lastEditedTime', 'createdBy', 'lastEditedBy', 'page', 'item'];
    for (const type of types) expect(renderToStaticMarkup(<FieldTypeIcon type={type} />)).toContain('<svg');
    expect(renderToStaticMarkup(<FieldTypeIcon type="text" />)).not.toBe(renderToStaticMarkup(<FieldTypeIcon type="number" />));
  });
});

describe('fieldTypeLabel', () => {
  it('names the type, with the option count of a choice field and the format of a number', () => {
    expect(fieldTypeLabel(field('text'))).toBe('Text');
    expect(fieldTypeLabel(field('select', { options: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }] }))).toBe('Select · 2 options');
    expect(fieldTypeLabel(field('select', { options: [{ id: 'a', name: 'A' }] }))).toBe('Select · 1 option');
    expect(fieldTypeLabel(field('number', { format: 'currency' }))).toBe('Currency');
  });
});

describe('FieldTypeSelect', () => {
  it('has an icon for every type a person can add or import', () => {
    for (const { type } of [...ADDABLE_FIELD_TYPES, ...IMPORT_TYPES]) expect(renderToStaticMarkup(<FieldTypeIcon type={type} />)).toContain('<svg');
  });

  it('shows the icon of the chosen type and of every option, and reports the type picked', () => {
    const onChange = vi.fn();
    render(<FieldTypeSelect aria-label="Field type" value="number" types={ADDABLE_FIELD_TYPES} onChange={onChange} />);
    const trigger = screen.getByRole('combobox', { name: 'Field type' });
    expect(trigger.querySelector('svg')).not.toBeNull();
    fireEvent.click(trigger);
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(ADDABLE_FIELD_TYPES.length);
    for (const option of options) expect(option.querySelector('svg')).not.toBeNull();
    fireEvent.click(screen.getByRole('option', { name: 'Formula' }));
    expect(onChange).toHaveBeenCalledWith('formula');
  });

  it('still shows a type that cannot be chosen, by its name', () => {
    render(<FieldTypeSelect aria-label="Field type" value="text" types={[{ type: 'number', label: 'Number' }]} onChange={() => undefined} />);
    expect(screen.getByRole('combobox', { name: 'Field type' })).toHaveTextContent('Text');
  });
});
