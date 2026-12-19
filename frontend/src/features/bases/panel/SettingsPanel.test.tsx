/**
 * @file SettingsPanel.test.tsx
 * @description A view's and a block's settings in the side panel: a chart view's sections under "Base › view" applying a change to the view's chart, a pivot view's applying a change to its pivot, a dashboard chart block's applying to that block (its title naming it in the breadcrumb), a kanban's Layout, Fields and Colors with the asked-for section, a grid's Freeze and Wrap switches, a locked view, Esc and the back arrow returning to the record, and a deleted view closing the settings.
 */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readBaseDoc, type BaseDoc } from '@/items/bases/types';
import type { OpenSettings } from '@/stores/baseRecordStore';

vi.mock('@/sync/adapter', () => ({ offlineUpdateItem: vi.fn(() => Promise.resolve()) }));
vi.mock('@/stores/undoLog', () => ({ readUndoLog: vi.fn(() => Promise.resolve(null)), writeUndoLog: vi.fn(() => Promise.resolve()) }));
vi.mock('@/sync/bases/baseRows', () => ({ readCellClocks: vi.fn(() => Promise.resolve({})) }));

const { SettingsPanel } = await import('./SettingsPanel');
const { useBaseDocStore } = await import('@/stores/baseDocStore');
const { useBaseRecordStore } = await import('@/stores/baseRecordStore');

const BASE = 'b1';
const view = (id: string, name: string, type: string, config: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({ id, name, type, filter: { all: [] }, sorts: [], groups: [], fields: [], colors: [], config, ...extra });
const docJson = {
  primaryField: 'f_name',
  fields: {
    f_name: { id: 'f_name', name: 'Name', type: 'text' },
    f_amt: { id: 'f_amt', name: 'Amount', type: 'number' },
    f_cat: { id: 'f_cat', name: 'Category', type: 'select', config: { options: [{ id: 'o1', name: 'Rent', color: 'blue' }, { id: 'o2', name: 'Food', color: 'green' }] } },
    f_date: { id: 'f_date', name: 'Date', type: 'date' },
  },
  fieldOrder: ['f_name', 'f_amt', 'f_cat', 'f_date'],
  views: {
    v_grid: view('v_grid', 'All', 'grid'),
    v_chart: view('v_chart', 'Spending', 'chart', { chart: { type: 'bar', x: { field: 'f_cat' } } }),
    v_pivot: view('v_pivot', 'Months', 'pivot', { pivot: { rows: [{ field: 'f_cat' }], measures: [{ agg: 'count' }] } }),
    v_board: view('v_board', 'Board', 'kanban', { groupField: 'f_cat' }),
    v_locked: view('v_locked', 'Locked', 'chart', {}, { locked: true }),
    v_dash: view('v_dash', 'Dashboard', 'dashboard', { blocks: [{ id: 'k1', kind: 'chart', span: 2, height: 'M', useFilter: true, spec: { type: 'bar', title: 'By category', x: { field: 'f_cat' } } }, { id: 'k2', kind: 'text', span: 1, height: 'S', useFilter: false, text: 'Hi' }] }),
  },
  viewOrder: ['v_grid', 'v_chart', 'v_pivot', 'v_board', 'v_locked', 'v_dash'],
};

const live = (): BaseDoc => useBaseDocStore.getState().docs[BASE] ?? readBaseDoc(null);

/** The panel as the side panel shows it: the open settings over the live document. */
function Harness() {
  const doc = useBaseDocStore((s) => s.docs[BASE]);
  const open = useBaseRecordStore((s) => s.settings);
  return doc && open ? <SettingsPanel baseId={BASE} baseName="Budget" doc={doc} open={open} /> : <p>closed</p>;
}

function show(open: OpenSettings) {
  useBaseRecordStore.getState().openSettings(open);
  return render(<Harness />);
}

function pick(name: string, option: string) {
  fireEvent.click(screen.getByRole('combobox', { name }));
  fireEvent.click(screen.getByRole('option', { name: option }));
}

const scrolled = vi.fn();

describe('SettingsPanel', () => {
  beforeEach(() => {
    scrolled.mockClear();
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled(this.getAttribute('data-settings-section'));
    };
    useBaseDocStore.setState({ docs: { [BASE]: readBaseDoc(JSON.stringify(docJson)) } });
    useBaseRecordStore.getState().release(BASE);
    useBaseRecordStore.getState().publish(BASE, []);
  });

  it('shows a chart view’s settings as one scroll of sections and applies a change to the view’s chart', () => {
    show({ kind: 'view', viewId: 'v_chart' });
    expect(screen.getByTestId('settings-panel-title')).toHaveTextContent('Spending');
    expect(screen.getByText('Budget')).toBeInTheDocument();
    expect(screen.queryByRole('tab')).toBeNull();
    const names = screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'));
    expect(names).toEqual(['Chart', 'X axis', 'Y axis', 'Group by (series)', 'Style', 'Filter this chart']);
    pick('Chart type', 'Line');
    expect((live().views.v_chart?.config.chart as { type: string }).type).toBe('line');
    expect(screen.getByTestId('chart-smooth')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('chart-cumulative'));
    expect((live().views.v_chart?.config.chart as { y: { cumulative: boolean } }).y.cumulative).toBe(true);
  });

  it('shows a pivot view’s settings and applies a change to its pivot', () => {
    show({ kind: 'view', viewId: 'v_pivot' });
    expect(screen.getByTestId('settings-panel-title')).toHaveTextContent('Months');
    const names = screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'));
    expect(names).toEqual(['Rows', 'Columns', 'Values', 'Display']);
    fireEvent.click(within(screen.getByRole('region', { name: 'Display' })).getByRole('checkbox', { name: 'Shade cells by value' }));
    expect((live().views.v_pivot?.config.pivot as { heat: boolean }).heat).toBe(true);
    pick('Show as', '% of total');
    expect((live().views.v_pivot?.config.pivot as { show: string }).show).toBe('total');
    fireEvent.click(screen.getByTestId('pivot-add-measure'));
    expect((live().views.v_pivot?.config.pivot as { measures: unknown[] }).measures).toEqual([{ agg: 'count', field: '' }, { agg: 'sum', field: 'f_amt' }]);
  });

  it('shows a dashboard chart block’s settings, named by its title, and writes to that block only', () => {
    show({ kind: 'block', viewId: 'v_dash', blockId: 'k1' });
    expect(screen.getByTestId('settings-panel-title')).toHaveTextContent('By category');
    fireEvent.change(screen.getByPlaceholderText('Untitled chart'), { target: { value: 'Spent' } });
    const blocks = live().views.v_dash?.config.blocks as { id: string; spec?: { title?: string }; text?: string }[];
    expect(blocks[0]?.spec?.title).toBe('Spent');
    expect(blocks[1]?.text).toBe('Hi');
    expect(screen.getByTestId('settings-panel-title')).toHaveTextContent('Spent');
  });

  it('shows a kanban’s Layout, Fields and Colors and applies each at once', () => {
    show({ kind: 'view', viewId: 'v_board', section: 'colors' });
    expect(screen.getByTestId('settings-panel-title')).toHaveTextContent('Board');
    const names = screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'));
    expect(names.slice(0, 3)).toEqual(['Layout', 'Fields', 'Colors']);
    // Customize › Colors brings its section into view.
    expect(scrolled).toHaveBeenCalledWith('colors');
    fireEvent.click(screen.getByRole('button', { name: 'Add color rule' }));
    expect(live().views.v_board?.colors).toHaveLength(1);
    fireEvent.click(within(screen.getByRole('region', { name: 'Fields' })).getByRole('button', { name: /^Amount/ }));
    expect(live().views.v_board?.fields.find((f) => f.id === 'f_amt')?.hidden).toBe(true);
    // Freezing and wrapping are a grid's.
    expect(screen.queryByRole('button', { name: 'Freeze Amount column' })).toBeNull();
  });

  it('freezes and wraps a grid’s columns from its Fields', () => {
    show({ kind: 'view', viewId: 'v_grid', section: 'fields' });
    const fields = screen.getByRole('region', { name: 'Fields' });
    expect(within(fields).getByRole('button', { name: 'Freeze Name column' })).toBeDisabled();
    fireEvent.click(within(fields).getByRole('button', { name: 'Freeze Amount column' }));
    fireEvent.click(within(fields).getByRole('button', { name: 'Wrap Category text' }));
    expect(live().views.v_grid?.fields.find((f) => f.id === 'f_amt')?.pinned).toBe(true);
    expect(live().views.v_grid?.fields.find((f) => f.id === 'f_cat')?.wrap).toBe(true);
    expect(within(fields).getByRole('button', { name: 'Freeze Amount column' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('says a locked view cannot be changed', () => {
    show({ kind: 'view', viewId: 'v_locked' });
    expect(screen.getByText(/This view is locked/)).toBeInTheDocument();
    expect(screen.queryByTestId('chart-settings')).toBeNull();
  });

  it('returns to the open record with Esc or the back arrow, leaving Esc to a focused text field', () => {
    useBaseRecordStore.getState().open('r1');
    show({ kind: 'view', viewId: 'v_chart' });
    const title = screen.getByPlaceholderText('Untitled chart');
    title.focus();
    fireEvent.keyDown(title, { key: 'Escape' });
    expect(useBaseRecordStore.getState().settings).not.toBeNull();
    // A checkbox does not keep Esc.
    const cumulative = screen.getByTestId('chart-cumulative');
    cumulative.focus();
    fireEvent.keyDown(cumulative, { key: 'Escape' });
    expect(useBaseRecordStore.getState()).toMatchObject({ settings: null, openRowId: 'r1' });
    show({ kind: 'view', viewId: 'v_chart' });
    fireEvent.click(screen.getAllByRole('button', { name: 'Back to the record' })[0] as HTMLElement);
    expect(useBaseRecordStore.getState().settings).toBeNull();
  });

  it('closes when the view is deleted, and for a block without settings', () => {
    show({ kind: 'view', viewId: 'v_chart' });
    act(() => useBaseDocStore.setState({ docs: { [BASE]: { ...live(), views: Object.fromEntries(Object.entries(live().views).filter(([id]) => id !== 'v_chart')) } } }));
    expect(useBaseRecordStore.getState().settings).toBeNull();
    act(() => useBaseRecordStore.getState().openSettings({ kind: 'block', viewId: 'v_dash', blockId: 'k2' }));
    expect(useBaseRecordStore.getState().settings).toBeNull();
  });
});
