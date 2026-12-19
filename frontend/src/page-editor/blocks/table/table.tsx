/**
 * @file table.tsx
 * @description The table block (stored as `AdvancedTable`) in the page: rows of cells of rich text, edited in place. A nested block (contract `NestedBlockDef`): its stored value, one
 * `table` element of `table-row`s of `table-data-cell`s, is its Slate content as it is, so the page saves the table exactly as
 * Yoopta writes it and a change to one cell changes that cell's row alone (the sync engine sends it as the row's granular key,
 * `<table>:row:<row>`; sync/blockDiff). A value of another shape stays a void block, kept as stored.
 * - Shape: shape.ts (what it edits, the normaliser). Keys: tableKeys.ts (Tab, Enter, the arrows, the row and column keys, select-all).
 *   Deleting, typing over cells, paste and copy: withTables.ts. Drawing and its chrome: TableView, CellView.
 * - The slash menu's "Table" puts a 3 by 3 table in place of an empty line (else under the line) with the caret in its first cell.
 * - Pasted HTML tables (not layout tables) become a table: a header row from `<thead>` or `<th>`,
 *   colours only from Drift's own copies, and the "Make it a database" chip for a moment.
 * Used by: blocks/index.
 */
import { buildTable, tableFromGrid } from '@/editor/plugins/table/commandSets/tableOps';
import { markPasted } from '@/editor/plugins/table/pasteChip';
import '@/editor/plugins/table/styles.css';
import { htmlTableToGrid } from '@/lib/table/clipboard';
import { newBlock } from '../../commands';
import type { NestedBlockDef } from '../contract';
import { blockIdAt, placeBlock } from '../place';
import { CellView, RowView } from './CellView';
import { normalizeTable, tableFromStored } from './shape';
import { tableEnter, tableKeydown, tableTab } from './tableKeys';
import { TableView } from './TableView';
import { withTables } from './withTables';
import './table.css';

/** A pasted HTML table as a table block's value; null for a layout table (emails, newsletters), which pastes as its contents. */
function parseTable(el: HTMLElement): unknown[] | null {
  if (!(el instanceof HTMLTableElement) || el.getAttribute('role') === 'presentation' || el.querySelector('table')) return null;
  const grid = htmlTableToGrid(el);
  if (!grid.cells[0]?.length) return null;
  const table = tableFromGrid(grid);
  markPasted(table.id);
  return [table];
}

export const table: NestedBlockDef = {
  kind: 'nested',
  type: 'AdvancedTable',
  element: 'table',
  emptyValue: () => [buildTable({ rows: 3, columns: 3 })],
  fromStored: tableFromStored,
  elements: { table: TableView, 'table-row': RowView, 'table-data-cell': CellView },
  normalize: normalizeTable,
  extend: withTables,
  keys: { enter: tableEnter, tab: tableTab, keydown: tableKeydown },
  shortcuts: { words: ['table'] },
  clipboard: { nodeNames: ['TABLE'], parse: parseTable },
  slash: {
    title: 'Table',
    description: 'Rows and columns of text, with colors and headers',
    group: 'Blocks',
    icon: 'table',
    aliases: ['grid', 'rows', 'columns', 'spreadsheet'],
    // In place of an empty line, with the caret in the first cell.
    run: ({ editor, path }) => placeBlock(editor, blockIdAt(editor, path), newBlock('AdvancedTable')),
  },
};
