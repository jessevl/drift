/**
 * @file pivotTable.test.tsx
 * @description The pivot table and view in the DOM: grid semantics (column and row headers, counts), keyboard movement of the current cell and Enter to drill, collapsing a group, drawing only the rows in view, and the view's toolbar (Settings opening the side panel's pivot settings and hidden on a locked view, a cell opening its rows, "View as table", the XLSX export of what shows).
 * Used by: Vitest.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { PivotResult } from '@/api/baseRowsApi';
import { newViewDef, readBaseDoc } from '@/items/bases/types';
import { buildPivotModel } from './pivotModel';
import { readPivotSpec } from './pivotSpec';
import { PivotTable } from './PivotTable';

const pivotRows = vi.fn<(baseId: string, request: unknown) => Promise<PivotResult>>();
const queryRows = vi.fn(() => Promise.resolve({ rows: [], next: null, rowsEpoch: 'e' }));
vi.mock('@/api/baseRowsApi', () => ({ pivotRows: (id: string, req: unknown) => pivotRows(id, req), queryRows: () => queryRows(), toBaseRow: (r: unknown) => r }));
const exportPivotXlsx = vi.fn(() => Promise.resolve({ notes: [] }));
vi.mock('../transfer/exportXlsx', () => ({ exportPivotXlsx: (...args: unknown[]) => exportPivotXlsx(...(args as [])) }));

const doc = readBaseDoc(
  JSON.stringify({
    primaryField: 'f_name',
    fieldOrder: ['f_name', 'f_stat', 'f_region', 'f_done'],
    fields: {
      f_name: { id: 'f_name', name: 'Name', type: 'text' },
      f_stat: { id: 'f_stat', name: 'Status', type: 'status', config: { options: [{ id: 'o_a', name: 'Open' }, { id: 'o_b', name: 'Done' }] } },
      f_region: { id: 'f_region', name: 'Region', type: 'text' },
      f_done: { id: 'f_done', name: 'Done', type: 'checkbox' },
    },
    views: {},
  }),
);

const result: PivotResult = {
  rowDims: [
    { field: 'f_stat', keys: [{ value: 'o_a', label: 'Open' }, { value: 'o_b', label: 'Done' }], truncated: false },
    { field: 'f_region', keys: [{ value: 'North' }, { value: 'South' }], truncated: false },
  ],
  colDims: [{ field: 'f_done', keys: [{ value: 0 }, { value: 1 }], truncated: false }],
  rows: [
    [0, 0],
    [0, 1],
    [1, 0],
  ],
  cols: [[0], [1]],
  values: [
    [
      [1, 2],
      [3, 4],
      [5, null],
    ],
  ],
  counts: [
    [1, 2],
    [3, 4],
    [5, 0],
  ],
  totals: [
    { row: [0], col: [0], values: [4], count: 4 },
    { row: [0], col: [1], values: [6], count: 6 },
    { row: [1], col: [0], values: [5], count: 5 },
    { row: [1], col: [1], values: [null], count: 0 },
  ],
  truncated: { rows: false, cols: false, cells: false },
  rowsEpoch: 'e',
};
const spec = readPivotSpec(doc, { rows: [{ field: 'f_stat' }, { field: 'f_region' }], cols: [{ field: 'f_done' }], totals: false });

describe('pivot table', () => {
  it('is a grid with column and row headers, moved through with the keyboard', () => {
    const onCell = vi.fn();
    render(<PivotTable model={buildPivotModel(doc, spec, result)} label="Deals" onCell={onCell} onToggleGroup={vi.fn()} />);
    const grid = screen.getByRole('grid', { name: 'Deals' });
    expect(grid.getAttribute('aria-rowcount')).toBe('6'); // one header row, two groups, three rows
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Status', 'Region', 'Unchecked', 'Checked']);
    expect(screen.getAllByRole('rowheader').map((h) => h.textContent)).toContain('North');
    grid.focus();
    fireEvent.keyDown(grid, { key: 'ArrowDown' });
    fireEvent.keyDown(grid, { key: 'ArrowRight' });
    const active = document.getElementById(grid.getAttribute('aria-activedescendant') ?? '');
    expect(active?.textContent).toBe('2');
    expect(active?.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(grid, { key: 'Enter' });
    expect(onCell).toHaveBeenCalledWith(expect.objectContaining({ kind: 'leaf', row: [0, 0] }), expect.objectContaining({ col: [1] }));
    fireEvent.keyDown(grid, { key: 'End', ctrlKey: true });
    expect(document.getElementById(grid.getAttribute('aria-activedescendant') ?? '')?.textContent).toBe('');
  });

  it('collapses a group from its subtotal line', () => {
    const onToggle = vi.fn();
    render(<PivotTable model={buildPivotModel(doc, spec, result)} label="Deals" onToggleGroup={onToggle} />);
    fireEvent.click(screen.getByRole('button', { name: 'Collapse Open' }));
    expect(onToggle).toHaveBeenCalledWith('"o_a"');
    const collapsed = buildPivotModel(doc, { ...spec, collapsed: ['"o_a"'] }, result);
    render(<PivotTable model={collapsed} label="Collapsed" onToggleGroup={onToggle} />);
    expect(within(screen.getByRole('grid', { name: 'Collapsed' })).getByRole('button', { name: 'Expand Open' })).toBeTruthy();
  });

  it('draws only the rows in view', () => {
    const many: PivotResult = { ...result, rowDims: [{ field: 'f_region', keys: Array.from({ length: 600 }, (_, i) => ({ value: `R${i}` })), truncated: false }], rows: Array.from({ length: 600 }, (_, i) => [i]), values: [Array.from({ length: 600 }, () => [1, 1])], counts: Array.from({ length: 600 }, () => [1, 1]), totals: [] };
    render(<PivotTable model={buildPivotModel(doc, readPivotSpec(doc, { rows: [{ field: 'f_region' }], cols: [{ field: 'f_done' }], totals: false }), many)} label="Many" />);
    const rows = within(screen.getByRole('grid', { name: 'Many' })).getAllByRole('row');
    expect(rows.length).toBeGreaterThan(5);
    expect(rows.length).toBeLessThan(60);
  });
});

describe('pivot view', () => {
  const view = { ...newViewDef('v_p', 'Deals', 'pivot'), config: { pivot: { rows: [{ field: 'f_stat' }, { field: 'f_region' }], cols: [{ field: 'f_done' }], totals: false } } };

  it('loads the pivot, drills into a cell, shows it as a table and exports it', async () => {
    const { PivotView } = await import('./PivotView');
    pivotRows.mockResolvedValue(result);
    render(<PivotView baseId="b1" workspace="w" doc={doc} view={view} search="" rowsKey="1" editable update={vi.fn()} onOpenRow={vi.fn()} onOpenView={vi.fn()} />);
    const grid = await screen.findByRole('grid', { name: 'Deals' });
    expect(pivotRows).toHaveBeenCalledWith('b1', expect.objectContaining({ rows: [expect.objectContaining({ field: 'f_stat' }), expect.objectContaining({ field: 'f_region' })] }));
    // Settings open in the base's side panel, and the button shows they are open; a second click closes them.
    const settings = screen.getByTestId('pivot-settings-button');
    fireEvent.click(settings);
    const { useBaseRecordStore } = await import('@/stores/baseRecordStore');
    expect(useBaseRecordStore.getState().settings).toEqual({ kind: 'view', viewId: 'v_p' });
    expect(settings).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(settings);
    expect(useBaseRecordStore.getState().settings).toBeNull();
    expect(settings).toHaveAttribute('aria-expanded', 'false');
    // The subtotal of Open reads 4 as well; the leaf South · Checked is the second.
    const four = within(grid).getAllByRole('gridcell').filter((c) => c.textContent === '4')[1];
    if (!four) throw new Error('no cell');
    fireEvent.click(four);
    expect(await screen.findByTestId('drill-panel')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Open · South · Checked' })).toBeTruthy();
    fireEvent.click(screen.getByTestId('pivot-flat'));
    expect(screen.getByTestId('pivot-flat-table').querySelectorAll('tbody tr')).toHaveLength(5);
    fireEvent.click(screen.getByTestId('pivot-export'));
    await waitFor(() => expect(exportPivotXlsx).toHaveBeenCalled());
  });

  it('keeps the settings of a locked view', async () => {
    const { PivotView } = await import('./PivotView');
    pivotRows.mockResolvedValue(result);
    render(<PivotView baseId="b1" workspace="w" doc={doc} view={{ ...view, locked: true }} search="" rowsKey="1" editable update={vi.fn()} onOpenRow={vi.fn()} onOpenView={vi.fn()} />);
    await screen.findByRole('grid', { name: 'Deals' });
    expect(screen.queryByTestId('pivot-settings-button')).toBeNull();
  });
});
