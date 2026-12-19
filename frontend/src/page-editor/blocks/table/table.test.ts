/**
 * @file table.test.ts
 * @description The table block's stored shape and sync in page-editor: an old and a new stored table open as an editable table and
 * save back unchanged; one cell typed in sends one granular row key (and a header switch the table's meta key), not the whole
 * block, while a new row sends the block (the sync engine's rule for a changed row order); the normaliser keeps a table block a table; and a table edited on another device applies row by row with the caret kept.
 */
import { describe, expect, it } from 'vitest';
import { Editor, Node, Transforms } from 'slate';
import { HistoryEditor } from 'slate-history';
import { toggleTableSwitch } from '@/editor/plugins/table/commandSets/tableOps';
import oldTable from '@/editor/plugins/table/testdata/oldAdvancedTable.json';
import { extractChangedBlocks } from '@/sync/blockDiff';
import { blockMapToSlate, slateToBlockMap, type BlockMap } from '../../adapter';
import { applyRemote } from '../../remote';
import { isBlockElement } from '../../types';
import { caretCell, caretInCell, cellTexts, editorOf, pageWithTable, storedTable } from './testTable';

const saved = (editor: Editor) => slateToBlockMap(editor.children);
/** Gives the rows and cells of the page's table the given ids (rows as another device made them). */
function withIds(doc: BlockMap, ids: Array<[string, string[]]>): BlockMap {
  const rows = (doc.t as ReturnType<typeof storedTable>).value[0]?.children ?? [];
  rows.forEach((row, r) => {
    const [rowId, cellIds] = ids[r] ?? [row.id, []];
    row.id = rowId;
    row.children.forEach((cell, c) => { cell.id = cellIds[c] ?? cell.id; });
  });
  return doc;
}
const diff = (before: BlockMap, after: BlockMap) => extractChangedBlocks(JSON.stringify(before), JSON.stringify(after));

describe('the table block: stored shape', () => {
  it('opens an old stored table as an editable table and saves it back unchanged', () => {
    const doc = oldTable as unknown as BlockMap;
    const editor = editorOf(doc);
    const block = editor.children[0];
    expect(isBlockElement(block) && block.value === undefined).toBe(true);
    expect(JSON.stringify(saved(editor))).toBe(JSON.stringify(doc));
  });

  it('opens a table as Drift writes it today and saves it back unchanged, around its paragraphs', () => {
    const doc = pageWithTable([['a', 'b'], ['c', 'd']]);
    const editor = editorOf(doc);
    expect(cellTexts(editor)).toEqual([['a', 'b'], ['c', 'd']]);
    expect(JSON.stringify(saved(editor))).toBe(JSON.stringify(doc));
  });

  it('keeps a stored value that is not a plain table as a void block, untouched', () => {
    const odd = storedTable([['a']], 0);
    (odd.value[0] as { children: unknown[] }).children.push({ id: 'x', type: 'paragraph', children: [{ text: 'not a row' }] });
    const doc = { t: odd };
    const editor = editorOf(doc);
    const block = editor.children[0];
    expect(isBlockElement(block) && block.value !== undefined).toBe(true);
    expect(saved(editor)).toEqual(doc);
  });
});

describe('the table block: sync', () => {
  it('sends one row key for one cell typed in, and nothing else', () => {
    const doc = pageWithTable([['a', 'b'], ['c', 'd'], ['e', 'f']]);
    const editor = editorOf(doc);
    caretInCell(editor, 1, 0);
    editor.insertText('!');
    const changes = diff(doc, saved(editor));
    expect(changes.blocks).toEqual({});
    expect(changes.deleted).toEqual([]);
    expect(Object.keys(changes.tableRowChanges ?? {})).toEqual(['t:row:r1']);
    expect(changes.tableMetaChanges).toBeUndefined();
  });

  it('sends the meta key for a header switch, and the whole block for a new row (the row order changed, as with Yoopta)', () => {
    const doc = pageWithTable([['a', 'b'], ['c', 'd']]);
    const editor = editorOf(doc);
    toggleTableSwitch(editor, [1, 0], 'headerColumn');
    const switched = diff(doc, saved(editor));
    expect(Object.keys(switched.tableMetaChanges ?? {})).toEqual(['t:meta']);
    expect(switched.blocks).toEqual({});

    const before = saved(editor);
    caretInCell(editor, 1, 1);
    editor.insertBreak(); // Enter in the last row adds a row
    const added = diff(before, saved(editor));
    expect(Object.keys(added.blocks)).toEqual(['t']);
    expect(Object.keys(added.tableRowChanges ?? {})).toEqual([]);
  });
});

describe('the table block: normaliser', () => {
  it('splits a second element out of a table block and wraps strays inside the table', () => {
    const editor = editorOf(pageWithTable([['a', 'b']]));
    Editor.withoutNormalizing(editor, () => {
      // Slate interop: shapes a paste or a remote edit could leave, written straight into the tree.
      Transforms.insertNodes(editor, { id: 'p', type: 'paragraph', children: [{ text: 'after' }], props: { nodeType: 'block' } } as unknown as Node, { at: [1, 1] });
      Transforms.insertNodes(editor, { id: 'loose', type: 'table-data-cell', children: [{ text: 'loose' }], props: { width: 200, asHeader: false, backgroundColor: null } } as unknown as Node, { at: [1, 0, 1] });
    });
    Editor.normalize(editor, { force: true });
    expect(cellTexts(editor)).toEqual([['a', 'b'], ['loose']]);
    const next = editor.children[2];
    expect(isBlockElement(next) && next.blockType).toBe('Paragraph');
    expect(Node.string(editor.children[2] as Node)).toBe('after');
  });

  it('turns a block whose table went into nothing', () => {
    const editor = editorOf(pageWithTable([['a']]));
    Transforms.removeNodes(editor, { at: [1, 0] });
    expect(editor.children.filter(isBlockElement).map((b) => b.blockId)).toEqual(['a', 'b']);
  });
});

describe('the table block: edits from another device', () => {
  it('applies a row added and a cell edited elsewhere, keeping the caret in its cell and out of undo', () => {
    const editor = editorOf(pageWithTable([['a', 'b'], ['c', 'd']]));
    caretInCell(editor, 1, 1, 1);
    const remote = withIds(pageWithTable([['A', 'b'], ['new', 'row'], ['c', 'd']]), [['r0', ['c00', 'c01']], ['rx', ['cx0', 'cx1']], ['r1', ['c10', 'c11']]]);
    applyRemote(editor, blockMapToSlate(remote).nodes);
    expect(cellTexts(editor)).toEqual([['A', 'b'], ['new', 'row'], ['c', 'd']]);
    expect(caretCell(editor)).toEqual([2, 1]);
    expect(editor.selection?.anchor.offset).toBe(1);
    expect(saved(editor)).toEqual(remote);
    if (HistoryEditor.isHistoryEditor(editor)) expect(editor.history.undos).toHaveLength(0);
  });

  it('applies a row removed and rows moved elsewhere', () => {
    const editor = editorOf(pageWithTable([['a'], ['b'], ['c']]));
    caretInCell(editor, 2, 0);
    const remote = withIds(pageWithTable([['c'], ['a']]), [['r2', ['c20']], ['r0', ['c00']]]);
    applyRemote(editor, blockMapToSlate(remote).nodes);
    expect(cellTexts(editor)).toEqual([['c'], ['a']]);
    expect(caretCell(editor)).toEqual([0, 0]);
    expect(saved(editor)).toEqual(remote);
  });
});
