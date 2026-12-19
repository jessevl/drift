/**
 * @file toolbarModel.test.ts
 * @description The toolbar's pills and their summaries, what Customize lists per view type, the overflow entries (a viewer sees no editing ones), and when the formula bar shows.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { emptyBaseDoc, newViewDef, type BaseDoc, type FieldDef, type ViewDef } from '@/items/bases/types';
import { addField, addOption } from './docOps';
import { customizeEntries, filterLabel, fitPills, formulaBarShown, groupLabel, overflowItems, sortLabel, toolbarPills } from './toolbarModel';

function fixture(): { doc: BaseDoc; category: string; date: string; amount: string; rent: string } {
  const a = addField(emptyBaseDoc(), 'Category', 'select');
  const o = addOption(a.doc, a.id, 'Rent');
  const b = addField(o.doc, 'Date', 'date');
  const c = addField(b.doc, 'Amount', 'number');
  return { doc: c.doc, category: a.id, date: b.id, amount: c.id, rent: o.id };
}

const grid = (over: Partial<ViewDef> = {}): ViewDef => ({ ...newViewDef('v', 'Grid'), ...over });

describe('summaries', () => {
  it('names a single condition with the field, the operator and the value', () => {
    const { doc, category, rent } = fixture();
    expect(filterLabel(doc, { all: [{ field: category, op: 'isNot', value: rent }] })).toBe('Category is not Rent');
    expect(filterLabel(doc, { all: [{ field: category, op: 'isEmpty' }] })).toBe('Category is empty');
  });

  it('counts conditions when there are several, and reads "Filter" when none', () => {
    const { doc, category, amount } = fixture();
    expect(filterLabel(doc, { all: [] })).toBe('Filter');
    expect(filterLabel(doc, { all: [{ field: category, op: 'isEmpty' }, { field: amount, op: 'gt', value: 5 }] })).toBe('2 filters');
    // A group holding one condition still reads as that condition.
    expect(filterLabel(doc, { all: [{ any: [{ field: amount, op: 'gt', value: 5 }] }] })).toBe('Amount > 5');
  });

  it('words a sort by the kind of field', () => {
    const { doc, date, amount, category } = fixture();
    expect(sortLabel(doc, [])).toBe('Sort');
    expect(sortLabel(doc, [{ field: date, dir: 'desc' }])).toBe('Date, newest');
    expect(sortLabel(doc, [{ field: date, dir: 'asc' }])).toBe('Date, oldest');
    expect(sortLabel(doc, [{ field: amount, dir: 'desc' }])).toBe('Amount, high to low');
    expect(sortLabel(doc, [{ field: category, dir: 'asc' }, { field: date, dir: 'asc' }])).toBe('Category, A to Z +1');
  });

  it('names the grouping', () => {
    const { doc, date, category } = fixture();
    expect(groupLabel(doc, [])).toBe('Group');
    expect(groupLabel(doc, [{ field: date, dir: 'asc', bucket: 'month' }])).toBe('Group: Date');
    expect(groupLabel(doc, [{ field: category, dir: 'asc' }, { field: date, dir: 'asc' }])).toBe('Group: Category +1');
  });
});

describe('toolbarPills', () => {
  it('offers Filter, Sort, Group and Customize on a grid, marking the ones that are set', () => {
    const { doc, amount } = fixture();
    const pills = toolbarPills(doc, grid({ sorts: [{ field: amount, dir: 'asc' }] }));
    expect(pills.map((p) => p.id)).toEqual(['filter', 'sort', 'group', 'customize']);
    expect(pills.filter((p) => p.active).map((p) => p.id)).toEqual(['sort']);
  });

  it('offers Group on a grid, a timeline and a kanban (swimlanes), not on other views, and nothing on a form', () => {
    const { doc } = fixture();
    expect(toolbarPills(doc, grid({ type: 'kanban' })).map((p) => p.id)).toEqual(['filter', 'sort', 'group', 'customize']);
    expect(toolbarPills(doc, grid({ type: 'gallery' })).map((p) => p.id)).toEqual(['filter', 'sort', 'customize']);
    expect(toolbarPills(doc, grid({ type: 'timeline' })).map((p) => p.id)).toEqual(['filter', 'sort', 'group', 'customize']);
    expect(toolbarPills(doc, grid({ type: 'form' }))).toEqual([]);
    // A pivot is narrowed by a filter; its own settings order and lay out its keys.
    expect(toolbarPills(doc, grid({ type: 'pivot' })).map((p) => p.id)).toEqual(['filter']);
    // A chart's Settings hold what it can change: Customize has nothing to offer it.
    expect(toolbarPills(doc, grid({ type: 'chart' })).map((p) => p.id)).toEqual(['filter', 'sort']);
  });
});

describe('customizeEntries', () => {
  it('lists fields, layout for the views that have one, colors and the row height of a grid', () => {
    expect(customizeEntries(grid())).toEqual(['fields', 'colors', 'height']);
    expect(customizeEntries(grid({ type: 'calendar' }))).toEqual(['fields', 'layout', 'colors']);
    expect(customizeEntries(grid({ type: 'form' }))).toEqual([]);
    for (const type of ['chart', 'pivot', 'dashboard'] as const) expect(customizeEntries(grid({ type }))).toEqual([]);
  });
});

describe('overflowItems', () => {
  const state = { view: grid(), readOnly: false, canUndo: true, canRedo: false, hasRowSelection: false, formulaBarOn: false };
  const ids = (s: Parameters<typeof overflowItems>[0]) => overflowItems(s).map((i) => i.id);

  it('holds history, adding, the formula bar, expand and data in and out', () => {
    expect(ids(state)).toEqual(['undo', 'redo', 'add-field', 'delete-rows', 'formula-bar', 'expand', 'import', 'export', 'print']);
    const items = overflowItems(state);
    expect(items.find((i) => i.id === 'undo')?.disabled).toBe(false);
    expect(items.find((i) => i.id === 'redo')?.disabled).toBe(true);
    expect(items.find((i) => i.id === 'delete-rows')).toMatchObject({ disabled: true, danger: true });
  });

  it('marks the formula bar when it is on, and shows it only on a grid', () => {
    expect(overflowItems({ ...state, formulaBarOn: true }).find((i) => i.id === 'formula-bar')?.checked).toBe(true);
    expect(ids({ ...state, view: grid({ type: 'kanban' }) })).not.toContain('formula-bar');
  });

  it('gives a viewer no editing entries', () => {
    expect(ids({ ...state, readOnly: true })).toEqual(['formula-bar', 'expand', 'export', 'print']);
  });
});

describe('formulaBarShown', () => {
  const field = (type: FieldDef['type']): FieldDef => ({ id: 'f', name: 'F', type, config: {} });
  it('stays hidden until switched on or a formula cell is selected', () => {
    expect(formulaBarShown(false, undefined)).toBe(false);
    expect(formulaBarShown(false, field('text'))).toBe(false);
    expect(formulaBarShown(true, field('text'))).toBe(true);
    expect(formulaBarShown(false, field('formula'))).toBe(true);
  });
});

describe('fitPills', () => {
  const pill = (id: 'filter' | 'sort' | 'group' | 'customize', active = false) => ({ id, label: id, active });
  const all = [pill('filter'), pill('sort'), pill('group'), pill('customize')];
  const ids = (list: readonly { id: string }[]) => list.map((p) => p.id);

  it('shows every pill when there is room, and lets a narrow phone toolbar wrap', () => {
    expect(fitPills(all, 1000).hidden).toEqual([]);
    expect(fitPills(all, 400).hidden).toEqual([]);
  });

  it('moves Customize into the overflow first when the row is tight', () => {
    const { shown, hidden } = fitPills(all, 710);
    expect(ids(shown)).toEqual(['filter', 'sort', 'group']);
    expect(ids(hidden)).toEqual(['customize']);
  });

  it('keeps a pill that has something set, and drops inactive ones from the end', () => {
    const { shown, hidden } = fitPills([pill('filter'), pill('sort'), pill('group', true), pill('customize')], 640);
    expect(ids(shown)).toEqual(['filter', 'group']);
    expect(ids(hidden)).toEqual(['sort', 'customize']);
  });

  it('keeps "+ Record" on the row of a stage narrowed by the wide side panel', () => {
    const { shown, hidden } = fitPills(all, 570);
    expect(ids(shown)).toEqual(['filter', 'sort']);
    expect(ids(hidden)).toEqual(['group', 'customize']);
  });
});
