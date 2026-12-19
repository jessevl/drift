/**
 * @file keptCards.test.tsx
 * @description The text a conversion kept for a cell shows on kanban and gallery cards and in workbook rows.
 * Used by: Vitest.
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { emptyBaseDoc, type BaseRow, type FieldDef } from '@/items/bases/types';
import { sheetRow } from '../transfer/exportXlsx';
import { CardBody } from './CardBody';

const name: FieldDef = { id: 'f_name', name: 'Name', type: 'text', config: {} };
const qty: FieldDef = { id: 'f_qty', name: 'Qty', type: 'number', config: {} };
const doc = { ...emptyBaseDoc(), primaryField: 'f_name', fields: { f_name: name, f_qty: qty }, fieldOrder: ['f_name', 'f_qty'] };
const row = (data: BaseRow['data']): BaseRow => ({ id: 'r', data, calc: {}, hlc: {} }) as unknown as BaseRow;

describe('kept conversion text', () => {
  it('shows on a card where the cell is empty', () => {
    render(<CardBody doc={doc} row={row({ f_name: 'Apple', '~f_qty': 'a dozen' })} fields={[qty]} />);
    expect(screen.getByTestId('kept-text')).toHaveTextContent('a dozen');
  });

  it('is left out of a card once the cell has a value', () => {
    render(<CardBody doc={doc} row={row({ f_name: 'Apple', f_qty: 3, '~f_qty': 'a dozen' })} fields={[qty]} />);
    expect(screen.queryByTestId('kept-text')).toBeNull();
  });

  it('fills the empty cell of a workbook row', () => {
    expect(sheetRow([name, qty], row({ f_name: 'Apple', '~f_qty': 'a dozen' }))).toEqual(['Apple', 'a dozen']);
    expect(sheetRow([name, qty], row({ f_name: 'Pear', f_qty: 3, '~f_qty': 'x' }))).toEqual(['Pear', 3]);
  });
});
