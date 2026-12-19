/**
 * @file withTables.ts
 * @description What the page's one editor does inside tables (the table block's `extend`), through Slate's own methods so a phone's keyboard (composition,
 * `beforeinput`) reaches them as the desktop's does:
 * - Backspace at the start of a cell, and Delete at its end, do nothing: cells are never merged.
 * - Deleting (or typing over) a selection that spans cells empties those cells, the rectangle between its ends, and the caret goes
 *   to the first; a selection that reaches from a table into the blocks around it takes the table whole.
 * - A paste in a table is always the table's: a grid (a spreadsheet's tab-separated rows, an HTML table) goes over the cells from the
 *   caret, growing the table as needed, and a value over a range of cells fills each; anything else goes into the cell as plain text.
 * - A copy of cells is their rectangle as tab-separated text and an HTML table; a copy inside one cell is its text, which pastes into
 *   a line as text; a copy that reaches out of a table takes the table whole.
 * Used by: the table block (table.tsx).
 */
import { Editor, Node, Path, Point, Range, Transforms, type Element } from 'slate';
import { HistoryEditor } from 'slate-history';
import type { ReactEditor } from 'slate-react';
import { clearCellRange } from '@/editor/plugins/table/commandSets/helpers';
import { pasteGrid } from '@/editor/plugins/table/commandSets/tableOps';
import type { TableElement } from '@/editor/plugins/table/types';
import { getCellRect, isMultiCellRect } from '@/lib/table/cellRange';
import { gridToTSV, readClipboardGrid, tableDataToHTML, tableToClipboardData } from '@/lib/table/clipboard';
import { paragraphBlock } from '../../commands';
import { blocksInRange, encodeFragment, SLATE_FRAGMENT, syncSelection } from '../../text/clipboard/copy';
import { inlineHtml, writeBlocks } from '../../text/clipboard/driftClipboard';
import { blockSelectionOf } from '../../ui/blockSelection';
import { cellEntry, isTableBlock } from './shape';

/** One undo step for a change. */
function oneStep(editor: Editor, change: () => void): void {
  if (HistoryEditor.isHistoryEditor(editor)) HistoryEditor.withNewBatch(editor, change);
  else change();
}

/** Whether a selection reaches from a table into another block (or another table): it is taken whole at its table ends. */
function reachesOutOfTable(editor: Editor, range: Range): boolean {
  const [start, end] = Range.edges(range);
  return start.path[0] !== end.path[0] && (isTableBlock(editor, start.path[0]) || isTableBlock(editor, end.path[0]));
}

/** The range with its ends that sit in tables widened to the whole tables. */
function wholeTables(editor: Editor, range: Range): Range {
  const [start, end] = Range.edges(range);
  const from = start.path[0] ?? 0;
  const to = end.path[0] ?? 0;
  return {
    anchor: isTableBlock(editor, from) ? Editor.start(editor, [from]) : start,
    focus: isTableBlock(editor, to) ? Editor.end(editor, [to]) : end,
  };
}

/**
 * Deletes a selection that reaches out of a table: the tables at its ends go whole, the blocks between go, and the text blocks at
 * its ends lose the part inside it (they are not joined: one of the ends is a table). The caret goes where the selection started.
 */
function deleteAcrossTables(editor: Editor, range: Range): void {
  const [start, end] = Range.edges(range);
  const from = start.path[0] ?? 0;
  const to = end.path[0] ?? 0;
  const startIsTable = isTableBlock(editor, from);
  const endIsTable = isTableBlock(editor, to);
  const endBlock = Editor.pathRef(editor, [to]);
  Editor.withoutNormalizing(editor, () => {
    if (endIsTable) Transforms.removeNodes(editor, { at: [to] });
    else Transforms.delete(editor, { at: { anchor: Editor.start(editor, [to]), focus: end } });
    for (let index = to - 1; index > from; index--) Transforms.removeNodes(editor, { at: [index] });
    if (startIsTable) Transforms.removeNodes(editor, { at: [from] });
    else Transforms.delete(editor, { at: { anchor: start, focus: Editor.end(editor, [from]) } });
  });
  const endPath = endBlock.unref();
  if (!startIsTable) Transforms.select(editor, start);
  else if (!endIsTable && endPath) Transforms.select(editor, Editor.start(editor, endPath));
  // Both ends were tables: an empty line takes their place.
  else Transforms.insertNodes(editor, paragraphBlock(), { at: [Math.min(from, editor.children.length)], select: true });
}

export function withTables(editor: Editor & ReactEditor): void {
  const { deleteBackward, deleteForward, deleteFragment, insertText, insertData, setFragmentData } = editor;

  editor.deleteBackward = (unit) => {
    const { selection } = editor;
    const cell = selection && Range.isCollapsed(selection) ? cellEntry(editor, selection.anchor) : null;
    if (selection && cell && Point.equals(selection.anchor, Editor.start(editor, cell[1]))) return;
    deleteBackward(unit);
  };

  editor.deleteForward = (unit) => {
    const { selection } = editor;
    const cell = selection && Range.isCollapsed(selection) ? cellEntry(editor, selection.anchor) : null;
    if (selection && cell && Point.equals(selection.anchor, Editor.end(editor, cell[1]))) return;
    deleteForward(unit);
  };

  editor.deleteFragment = (options) => {
    const { selection } = editor;
    if (selection && Range.isExpanded(selection) && !blockSelectionOf(editor).run()) {
      const rect = getCellRect(editor, selection);
      if (isMultiCellRect(rect)) return clearCellRange(editor, rect);
      if (reachesOutOfTable(editor, selection)) return deleteAcrossTables(editor, selection);
    }
    deleteFragment(options);
  };

  // Typing over a selection of cells (or one reaching out of a table) clears them first; Slate would merge them.
  editor.insertText = (text, options) => {
    const { selection } = editor;
    if (!options?.at && selection && Range.isExpanded(selection) && !blockSelectionOf(editor).run() && (isMultiCellRect(getCellRect(editor, selection)) || reachesOutOfTable(editor, selection))) {
      editor.deleteFragment();
    }
    insertText(text, options);
  };

  editor.insertData = (data) => {
    const rect = editor.selection ? getCellRect(editor, editor.selection) : null;
    if (!rect) return insertData(data);
    const grid = readClipboardGrid(data);
    const single = grid && grid.cells.length === 1 && grid.cells[0]?.length === 1 ? grid.cells[0][0] : undefined;
    oneStep(editor, () => {
      if (grid && (!single || isMultiCellRect(rect))) {
        const last = pasteGrid(editor, grid, rect);
        if (last) Transforms.select(editor, Editor.end(editor, last));
        return;
      }
      // Anything else is plain text in the cell; its line breaks stay inside the cell. Over a range of cells it fills each.
      const text = (single ? single.text : data.getData('text/plain')).replace(/\r\n?/g, '\n');
      if (!text) return;
      if (isMultiCellRect(rect)) {
        const last = pasteGrid(editor, { cells: [[{ text }]], fromDrift: false }, rect);
        if (last) Transforms.select(editor, Editor.end(editor, last));
        return;
      }
      Transforms.insertText(editor, text);
    });
  };

  editor.setFragmentData = (data, originEvent) => {
    if (originEvent === 'copy' || originEvent === 'cut') syncSelection(editor);
    const { selection } = editor;
    // Whole blocks selected copy as blocks (text/clipboard/copy).
    if (!selection || Range.isCollapsed(selection) || blockSelectionOf(editor).run()) return setFragmentData(data, originEvent);
    const rect = getCellRect(editor, selection);
    if (isMultiCellRect(rect)) {
      const [table] = Editor.node(editor, rect.tablePath);
      const cells = tableToClipboardData(table as unknown as TableElement, rect);
      data.setData('text/plain', gridToTSV(cells.cells.map((row) => row.map((cell) => cell.text))));
      data.setData('text/html', tableDataToHTML(cells));
      return;
    }
    if (rect) {
      // Inside one cell: its text, as a part of a line (it pastes into a line as text, not as a table).
      const cell = cellEntry(editor, selection.anchor);
      // Slate interop: a cell is an element of the stored shape.
      const fragment = cell ? Node.fragment(cell[0] as unknown as Element, { anchor: relative(selection.anchor, cell[1]), focus: relative(selection.focus, cell[1]) }) : [];
      const content = [{ type: 'paragraph', children: fragment }];
      const encoded = encodeFragment(content);
      data.setData(SLATE_FRAGMENT, encoded);
      data.setData('text/html', `<span data-slate-fragment="${encoded}">${inlineHtml(fragment)}</span>`);
      data.setData('text/plain', Editor.string(editor, selection));
      return;
    }
    if (reachesOutOfTable(editor, selection)) {
      const { html, text } = writeBlocks(blocksInRange(editor, wholeTables(editor, selection)));
      data.setData('text/html', html);
      data.setData('text/plain', text);
      return;
    }
    setFragmentData(data, originEvent);
  };
}

/** A point inside the node at `base`, relative to it. */
const relative = (point: Point, base: Path): Point => ({ path: point.path.slice(base.length), offset: point.offset });
