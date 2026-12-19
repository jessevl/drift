/**
 * @file groupHeader.test.tsx
 * @description A group header line of the grid: the group's name and row count (the server's count over every row of a windowed base), the toggle that collapses it, and its calculations under their columns; the placeholder line of a row not loaded yet.
 * Used by: Vitest.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { emptyBaseDoc, newViewDef, type FieldDef } from '@/items/bases/types';
import { buildColumns } from './columns';
import { GroupHeader, PendingRow } from './GroupHeader';

describe('GroupHeader', () => {
  it('shows the name, the count and the calculations, and toggles the group', () => {
    const doc = emptyBaseDoc();
    const name = doc.fields[doc.primaryField] as FieldDef;
    const qty: FieldDef = { id: 'f_qty', name: 'Qty', type: 'number', config: {} };
    const view = newViewDef('v1', 'Grid');
    const fields = [name, qty];
    const onToggle = vi.fn();
    render(
      <GroupHeader
        id="/o_a"
        label="Open"
        count={12_345}
        depth={0}
        collapsed={false}
        style={{}}
        fields={fields}
        columns={buildColumns(doc, view, fields)}
        aggregateOf={(id) => (id === 'f_qty' ? 'sum' : undefined)}
        valueOf={(field, agg) => `${field.id}:${agg}`}
        onToggle={onToggle}
      />,
    );
    expect(screen.getByTestId('group-count').textContent).toBe((12_345).toLocaleString());
    expect(screen.getByTestId('group-aggregate').textContent).toBe('f_qty:sum');
    const toggle = screen.getByRole('button', { name: /Open/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(toggle);
    expect(onToggle).toHaveBeenCalledWith('/o_a');
  });

  it('numbers a placeholder line by its place in the view', () => {
    render(<PendingRow number={40_001} style={{}} />);
    expect(screen.getByTestId('base-row-placeholder').textContent).toContain('40001');
  });
});
