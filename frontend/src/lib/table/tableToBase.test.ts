/**
 * @file tableToBase.test.ts
 * @description Unit tests for turning a table element into a base: field names and types (stored and detected), options, the view an older table's filter, sort and totals become, unreadable cells, an empty table, a 5,000-row table, and the database features an older table is recognised by.
 */
import { describe, expect, it } from 'vitest';
import { databaseFeatures, tableToBase, type ConvertibleTable } from './tableToBase';

/** A table element of the shape the editor stores. */
function table(rows: string[][], props: Record<string, unknown> = {}, widths: number[] = []): ConvertibleTable {
  return {
    props,
    children: rows.map((row) => ({
      type: 'table-row',
      children: row.map((text, c) => ({ type: 'table-data-cell', props: { width: widths[c] ?? 200 }, children: [{ text }] })),
    })),
  };
}

const fieldNamed = (result: ReturnType<typeof tableToBase>, name: string) => {
  const found = result.fields.find((f) => f.name === name);
  if (!found) throw new Error(`no field ${name}`);
  return { ...found, def: result.doc.fields[found.id] };
};

describe('field names', () => {
  it('uses the header row, and the first column is the primary field', () => {
    const result = tableToBase(table([['Task', 'Owner'], ['Write', 'Ann']], { headerRow: true }));
    expect(result.fields.map((f) => f.name)).toEqual(['Task', 'Owner']);
    expect(result.doc.primaryField).toBe(result.fields[0]?.id);
    expect(result.rows).toHaveLength(1);
  });

  it('falls back to the names an older table stored, then to Column n', () => {
    const named = tableToBase(table([['a', 'b', 'c']], { columnNames: { 1: 'Second' } }));
    expect(named.fields.map((f) => f.name)).toEqual(['Column 1', 'Second', 'Column 3']);
    expect(named.rows).toHaveLength(1);
  });

  it('makes duplicate names unique', () => {
    const result = tableToBase(table([['Item', 'item', 'Item'], ['a', 'b', 'c']], { headerRow: true }));
    expect(result.fields.map((f) => f.name)).toEqual(['Item', 'item (2)', 'Item (3)']);
  });
});

describe('stored column types', () => {
  const rows = [
    ['Rent', '€1,250.00', '31-01-2025', 'Open', 'a, b', 'p1'],
    ['Food', '€80.50', '2025-02-01', 'Done', 'b', 'p2'],
  ];
  const props = {
    headerRow: false,
    columnNames: { 0: 'Item', 1: 'Amount', 2: 'Due', 3: 'State', 4: 'Tags', 5: 'Page' },
    columnTypes: { 0: 'text', 1: 'number', 2: 'date', 3: 'select', 4: 'multi-select', 5: 'page' },
    columnFormats: { 1: { style: 'currency', currency: 'EUR', decimals: 2 } },
  };

  it('maps every type to a field type', () => {
    const result = tableToBase(table(rows, props));
    expect(result.fields.map((f) => f.type)).toEqual(['text', 'number', 'date', 'select', 'multiSelect', 'page']);
  });

  it('maps the number format to the field config and reads the numbers', () => {
    const result = tableToBase(table(rows, props));
    const amount = fieldNamed(result, 'Amount');
    expect(amount.def?.config).toMatchObject({ format: 'currency', currency: 'EUR', decimals: 2 });
    expect(result.rows[0]?.[amount.id]).toBe(1250);
    expect(result.rows[1]?.[amount.id]).toBe(80.5);
  });

  it('reads dates as ISO dates', () => {
    const result = tableToBase(table(rows, props));
    const due = fieldNamed(result, 'Due');
    expect(result.rows.map((r) => r[due.id])).toEqual(['2025-01-31', '2025-02-01']);
  });

  it('creates select options from the distinct values, with colors, and stores option ids', () => {
    const result = tableToBase(table(rows, props));
    const state = fieldNamed(result, 'State');
    const options = state.def?.config.options ?? [];
    expect(options.map((o) => o.name)).toEqual(['Open', 'Done']);
    expect(options.every((o) => typeof o.color === 'string')).toBe(true);
    expect(result.rows.map((r) => r[state.id])).toEqual([options[0]?.id, options[1]?.id]);

    const tags = fieldNamed(result, 'Tags');
    const tagOptions = tags.def?.config.options ?? [];
    expect(tagOptions.map((o) => o.name)).toEqual(['a', 'b']);
    expect(result.rows[0]?.[tags.id]).toEqual([tagOptions[0]?.id, tagOptions[1]?.id]);
  });

  it('keeps the id a page cell holds', () => {
    const result = tableToBase(table(rows, props));
    const page = fieldNamed(result, 'Page');
    expect(result.rows.map((r) => r[page.id])).toEqual([['p1'], ['p2']]);
  });

  it('stores a percent column as percent points', () => {
    const result = tableToBase(table([['A', '12.5%'], ['B', '0.5']], { columnTypes: { 1: 'number' }, columnFormats: { 1: { style: 'percent', decimals: 1 } } }));
    const second = result.fields[1];
    expect(result.doc.fields[second?.id ?? '']?.config.format).toBe('percent');
    expect(result.rows.map((r) => r[second?.id ?? ''])).toEqual([12.5, 50]);
  });

  it('keeps the whole column as text, and says so, when cells do not fit the type', () => {
    const result = tableToBase(table([['A', '10'], ['B', 'n/a'], ['C', 'soon'], ['D', '7']], { columnTypes: { 1: 'number' } }));
    const second = result.fields[1];
    expect(second?.type).toBe('text');
    expect(result.rows.map((r) => r[second?.id ?? ''])).toEqual(['10', 'n/a', 'soon', '7']);
    expect(result.report.unreadable).toEqual([{ column: 'Column 2', count: 2 }]);
    expect(result.report.notes.join(' ')).toContain('2 cells in "Column 2" could not be read as number');
  });

  it('makes the first column text whatever it was', () => {
    const result = tableToBase(table([['1'], ['2']], { columnTypes: { 0: 'number' } }));
    expect(result.fields[0]?.type).toBe('text');
    expect(result.report.notes.join(' ')).toContain('names each row');
  });
});

describe('detected column types', () => {
  it('detects numbers with their format, dates and web addresses', () => {
    const result = tableToBase(
      table(
        [
          ['Name', 'Price', 'Due', 'Site'],
          ['a', '€1,250.00', '2025-01-31', 'https://a.example'],
          ['b', '€80.50', '2025-02-01', 'https://b.example'],
        ],
        { headerRow: true },
      ),
    );
    expect(result.fields.map((f) => f.type)).toEqual(['text', 'number', 'date', 'url']);
    expect(fieldNamed(result, 'Price').def?.config).toMatchObject({ format: 'currency', currency: 'EUR' });
  });

  it('detects a choice column when few values repeat', () => {
    const rows = [['Name', 'State'], ...Array.from({ length: 30 }, (_, i) => [`row ${i}`, i % 2 ? 'Open' : 'Done'])];
    const result = tableToBase(table(rows, { headerRow: true }));
    expect(fieldNamed(result, 'State').type).toBe('select');
    expect(fieldNamed(result, 'State').def?.config.options?.map((o) => o.name)).toEqual(['Done', 'Open']);
  });

  it('leaves mixed text as text', () => {
    const result = tableToBase(table([['a', 'x'], ['b', '12'], ['c', 'y']]));
    expect(result.fields[1]?.type).toBe('text');
  });

  it('leaves empty cells out of the rows and empty rows out of the base', () => {
    const result = tableToBase(table([['a', ''], ['', ''], ['', '3']]));
    expect(result.rows).toHaveLength(2);
    expect(result.report.emptyRows).toBe(1);
    expect(result.report.notes.join(' ')).toContain('1 empty row was left out');
  });
});

describe('the view', () => {
  const props = {
    columnNames: { 0: 'Item', 1: 'Qty', 2: 'State' },
    columnTypes: { 0: 'text', 1: 'number', 2: 'select' },
    columnFilters: {
      1: { type: 'number', operator: 'gte', value: '3' },
      2: { type: 'select', operator: 'in', value: 'Open' },
    },
    sortInfo: { columnIndex: 1, direction: 'desc' },
    showCalculationRow: true,
    columnAggregations: { 1: 'sum', 0: 'count', 2: 'sum' },
    columnBackgroundColors: { 1: 'Blue', 2: 'Teal-not-a-color' },
    freezeFirstColumn: true,
  };
  const rows = [['a', '5', 'Open'], ['b', '1', 'Done']];

  it('is a grid view named Table with the widths, a frozen first column and the old colors', () => {
    const result = tableToBase(table(rows, props, [240, 90, 120]));
    const view = Object.values(result.doc.views)[0];
    expect(view?.name).toBe('Table');
    expect(view?.type).toBe('grid');
    expect(view?.fields.map((f) => f.width)).toEqual([240, 90, 120]);
    expect(view?.fields[0]?.pinned).toBe(true);
    expect(view?.colors).toEqual([expect.objectContaining({ target: 'cell', field: result.fields[1]?.id, color: 'blue' })]);
    expect(result.doc.viewOrder).toEqual([view?.id]);
  });

  it('carries the old filters over', () => {
    const result = tableToBase(table(rows, props));
    const view = Object.values(result.doc.views)[0];
    const state = fieldNamed(result, 'State');
    const open = state.def?.config.options?.find((o) => o.name === 'Open');
    expect(view?.filter).toEqual({
      all: [
        { field: result.fields[1]?.id, op: 'gte', value: 3 },
        { field: state.id, op: 'isAny', value: [open?.id] },
      ],
    });
  });

  it('carries the old sort and the footer aggregates over', () => {
    const result = tableToBase(table(rows, props));
    const view = Object.values(result.doc.views)[0];
    expect(view?.sorts).toEqual([{ field: result.fields[1]?.id, dir: 'desc' }]);
    expect(view?.fields.map((f) => f.aggregate)).toEqual(['countValues', 'sum', undefined]);
    expect(result.report.notes.join(' ')).toContain('needs numbers');
  });

  it('keeps every row: the old filter and sort were view state', () => {
    expect(tableToBase(table(rows, props)).rows).toHaveLength(2);
  });

  it('says what has no equivalent', () => {
    const result = tableToBase(table(rows, { ...props, columnFilters: { 1: { type: 'number', operator: 'gt', value: 'abc' } }, alternatingRows: true }));
    const notes = result.report.notes.join(' ');
    expect(notes).toContain('filter on column 2 has no equivalent');
    expect(notes).toContain('Alternating row colors');
  });
});

describe('size', () => {
  it('converts an empty table to fields without rows', () => {
    const result = tableToBase(table([['', ''], ['', '']]));
    expect(result.fields).toHaveLength(2);
    expect(result.rows).toEqual([]);
  });

  it('converts a table without cells to a base with a Name field', () => {
    const result = tableToBase({ children: [] });
    expect(result.fields.map((f) => f.name)).toEqual(['Name']);
    expect(result.doc.primaryField).toBe(result.fields[0]?.id);
  });

  it('converts 5,000 rows', () => {
    const rows = [['Name', 'Qty'], ...Array.from({ length: 5000 }, (_, i) => [`row ${i}`, String(i)])];
    const result = tableToBase(table(rows, { headerRow: true }));
    expect(result.rows).toHaveLength(5000);
    expect(result.fields[1]?.type).toBe('number');
    expect(result.rows[4999]?.[result.fields[1]?.id ?? '']).toBe(4999);
  });
});

describe('databaseFeatures', () => {
  it('finds none in a plain table, whatever else it carries', () => {
    expect(databaseFeatures(table([['a']], { headerRow: true, columnTypes: { 0: 'text' }, columnFilters: {}, alternatingRows: true })).any).toBe(false);
    expect(databaseFeatures({ children: [] }).any).toBe(false);
  });

  it('names what an older table used', () => {
    const features = databaseFeatures(
      table([['a']], {
        columnTypes: { 0: 'number' },
        columnFilters: { 0: { type: 'number', value: '1' } },
        sortInfo: { columnIndex: 0, direction: 'asc' },
        showCalculationRow: true,
        columnAggregations: { 0: 'sum' },
        columnNames: { 0: 'Qty' },
      }),
    );
    expect(features).toMatchObject({ typedColumns: true, filtered: true, sorted: true, totals: true, columnNames: true, any: true });
    expect(features.summary).toBe('types, filters, sorting, totals, column names');
  });

  it('ignores a cleared sort and empty settings', () => {
    expect(databaseFeatures(table([['a']], { sortInfo: { columnIndex: 0, direction: null }, columnFilters: { 0: {} }, columnAggregations: { 0: 'sum' } })).any).toBe(false);
  });
});
