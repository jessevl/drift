/**
 * @file testTable.ts
 * @description Test helpers for the table block: a stored page with a table of given texts (between two paragraphs), a page editor
 * holding it, the cell texts, and the caret's cell.
 * Used by: table.test, tableEditing.test.
 */
import { Editor, Node, Transforms } from 'slate';
import { blockMapToSlate, type BlockMap } from '../../adapter';
import { createBlockEditor } from '../../createBlockEditor';
import { isBlockElement } from '../../types';

const cell = (row: number, column: number, text: string) => ({
  id: `c${row}${column}`,
  type: 'table-data-cell',
  children: [{ text }],
  props: { width: 200, asHeader: false, backgroundColor: null },
});

/** The stored AdvancedTable block `t` with the given rows of texts (row ids r0, r1, …; cell ids c<row><column>). */
export function storedTable(rows: string[][], order = 1) {
  return {
    id: 't',
    type: 'AdvancedTable',
    meta: { order, depth: 0 },
    value: [
      {
        id: 't-e',
        type: 'table',
        children: rows.map((texts, r) => ({ id: `r${r}`, type: 'table-row', children: texts.map((text, c) => cell(r, c, text)), props: { backgroundColor: null } })),
        props: { headerColumn: false, headerRow: false, columnBackgroundColors: {} },
      },
    ],
  };
}

const paragraph = (id: string, text: string, order: number) => ({
  id,
  type: 'Paragraph',
  meta: { order, depth: 0 },
  value: [{ id: `${id}-e`, type: 'paragraph', children: [{ text }], props: { nodeType: 'block' } }],
});

/** A page: paragraph `above`, the table `t`, paragraph `below`. */
export function pageWithTable(rows: string[][], above = 'above', below = 'below'): BlockMap {
  return { a: paragraph('a', above, 0), t: storedTable(rows, 1), b: paragraph('b', below, 2) };
}

/** A page editor (the real stack) holding `doc`, normalised. */
export function editorOf(doc: BlockMap) {
  const editor = createBlockEditor();
  editor.children = blockMapToSlate(doc).nodes;
  Editor.normalize(editor, { force: true });
  return editor;
}

/** The texts of the table at top-level `index`, row by row. */
export function cellTexts(editor: Editor, index = 1): string[][] {
  const block = editor.children[index];
  const table = isBlockElement(block) ? block.children[0] : undefined;
  if (!table || !('children' in table)) return [];
  return table.children.map((row) => ('children' in row ? row.children.map((c) => Node.string(c)) : []));
}

/** Puts the caret in cell (row, column) of the table at `index`, at `offset` (or the cell's end). */
export function caretInCell(editor: Editor, row: number, column: number, offset?: number, index = 1) {
  const path = [index, 0, row, column];
  Transforms.select(editor, offset === undefined ? Editor.end(editor, path) : { path: path.concat(0), offset });
}

/** The caret's cell as [row, column], or null when it is not in a table cell. */
export function caretCell(editor: Editor): [number, number] | null {
  const path = editor.selection?.anchor.path;
  return path && path.length >= 5 ? [path[2] ?? -1, path[3] ?? -1] : null;
}
