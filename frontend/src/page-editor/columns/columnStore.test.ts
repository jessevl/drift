/**
 * @file columnStore.test.ts
 * @description The column layout of a page in the page editor, on a headless editor: where blocks are drawn (the group drawn by
 * its first block in the page), the layout following the edits (a new line joins the column of the
 * line before it, a removed block leaves its column and a group of one column dissolves, a document from another device changes
 * nothing), the drops (beside a block, into a column, out of the columns) with the blocks moved as there and one Undo step, the
 * slash menu's "Columns", and the stored document written back with the layout exactly as it came when nothing changed it.
 */
import { describe, expect, it } from 'vitest';
import { Editor, Transforms, type Descendant } from 'slate';
import { HistoryEditor } from 'slate-history';
import { ROW_LAYOUT_KEY, injectRowLayout, type ColumnsMetadata } from '@/editor/columns/rowLayout';
import { blockMapToSlate, slateToBlockMap } from '../adapter';
import { createBlockEditor } from '../createBlockEditor';
import { paragraphBlock } from '../commands';
import { isBlockElement } from '../types';
import { slashItems } from '../ui/slashController';
import { insertColumns } from './columnsSlash';
import { columnsOf } from './columnStore';

const stored = (id: string, order: number, text: string) => ({
  id,
  type: 'Paragraph',
  meta: { order, depth: 0 },
  value: [{ id: `${id}-e`, type: 'paragraph', children: [{ text }], props: { nodeType: 'block' } }],
});

const LAYOUT: ColumnsMetadata = {
  blocks: { a: { groupId: 'cg-1', columnIndex: 0, orderInColumn: 0 }, a2: { groupId: 'cg-1', columnIndex: 0, orderInColumn: 1 }, b: { groupId: 'cg-1', columnIndex: 1, orderInColumn: 0 } },
  groups: { 'cg-1': { columnCount: 2, columnWidths: [0.5, 0.5] } },
};

/** `top`, a group (`a`, `a2` | `b`), `end`; the store bound to a sidecar as the page binds it. */
function setup(layout: ColumnsMetadata | null = LAYOUT) {
  const doc: Record<string, unknown> = { top: stored('top', 0, 'Top'), a: stored('a', 1, 'A'), a2: stored('a2', 2, 'A2'), b: stored('b', 3, 'B'), end: stored('end', 4, 'End') };
  if (layout) doc[ROW_LAYOUT_KEY] = layout;
  const page = blockMapToSlate(doc);
  const editor = createBlockEditor();
  editor.children = page.nodes as Descendant[];
  const store = columnsOf(editor);
  const side = { sidecar: page.sidecar, saves: 0 };
  store.bind((meta, save) => {
    side.sidecar = injectRowLayout(side.sidecar, meta);
    if (save) side.saves++;
  });
  store.load(layout ?? { blocks: {}, groups: {} });
  // Each test's changes are read as the editor's change handler reads them: the operations of one change at a time.
  const change = (run: () => void, remote = false) => {
    editor.operations = [];
    run();
    store.track(remote);
  };
  return { editor, store, side, doc, change };
}

const ids = (editor: Editor) => editor.children.map((node) => (isBlockElement(node) ? node.blockId : '?'));
const undo = (editor: Editor) => HistoryEditor.isHistoryEditor(editor) && HistoryEditor.undo(editor);

describe('placements', () => {
  it('draw the group at its first block in the page, every member in its column, other blocks as they are', () => {
    const { store } = setup();
    expect(store.placement('top')).toBeUndefined();
    expect(store.placement('a')).toMatchObject({ groupId: 'cg-1', columnIndex: 0, orderInColumn: 0, group: { columns: [0, 1], widths: [0.5, 0.5] } });
    expect(store.placement('a2')).toMatchObject({ columnIndex: 0, orderInColumn: 1, group: null });
    expect(store.placement('b')).toMatchObject({ columnIndex: 1, group: null });
  });

  it('stay the same objects while nothing about them changes, and tell only the blocks that moved', () => {
    const { editor, store, change } = setup();
    const before = store.placement('a2');
    const told: string[] = [];
    for (const id of ['a', 'a2', 'b']) store.subscribe(id, () => told.push(id));
    change(() => Transforms.insertNodes(editor, paragraphBlock('new'), { at: [5] }));
    expect(store.placement('a2')).toBe(before);
    expect(told).toEqual([]);
    store.resize('cg-1', [0.3, 0.7]);
    expect(told).toEqual(['a']);
  });
});

describe('following the edits', () => {
  it('a new line after a block in a column joins that column; nothing is saved by the layout itself', () => {
    const { editor, store, side, change } = setup();
    const line = paragraphBlock('x');
    change(() => Transforms.insertNodes(editor, line, { at: [3] }));
    expect(store.layout().blocks[line.blockId]).toEqual({ groupId: 'cg-1', columnIndex: 0, orderInColumn: 2 });
    expect((side.sidecar[ROW_LAYOUT_KEY] as ColumnsMetadata).blocks[line.blockId]).toBeDefined();
    expect(side.saves).toBe(0);
  });

  it('a split of a column line (Enter) gives the new half the same column, right under it', () => {
    const { editor, store, change } = setup();
    change(() => {
      Transforms.select(editor, Editor.end(editor, [1]));
      editor.insertBreak();
    });
    const fresh = ids(editor)[2] ?? '';
    expect(store.layout().blocks[fresh]).toEqual({ groupId: 'cg-1', columnIndex: 0, orderInColumn: 1 });
    expect(store.layout().blocks.a2).toEqual({ groupId: 'cg-1', columnIndex: 0, orderInColumn: 2 });
  });

  it('a line put under the last block is left out of its column when asked', () => {
    const { editor, store, change } = setup({ ...LAYOUT, blocks: { ...LAYOUT.blocks, end: { groupId: 'cg-1', columnIndex: 1, orderInColumn: 1 } } });
    const line = paragraphBlock();
    store.skipNextAutoJoin();
    change(() => Transforms.insertNodes(editor, line, { at: [5] }));
    expect(store.layout().blocks[line.blockId]).toBeUndefined();
  });

  it('removing the only block of a column collapses it, and the group of one column goes (the key with it)', () => {
    const { editor, store, side, change } = setup();
    change(() => Transforms.removeNodes(editor, { at: [3] }));
    expect(store.layout()).toEqual({ blocks: {}, groups: {} });
    expect(store.placement('a')).toBeUndefined();
    expect(ROW_LAYOUT_KEY in side.sidecar).toBe(false);
  });

  it("a change from another device is not followed (its layout comes with it)", () => {
    const { editor, store, change } = setup();
    change(() => Transforms.removeNodes(editor, { at: [3] }), true);
    expect(store.layout()).toBe(LAYOUT);
  });

  it('a page without columns is not read on each change', () => {
    const { editor, store, change } = setup(null);
    change(() => Transforms.insertNodes(editor, paragraphBlock(), { at: [2] }));
    expect(store.layout()).toEqual({ blocks: {}, groups: {} });
  });
});

describe('drops', () => {
  it('beside a block in no group: a new group of halves, the block moved next to its target, one Undo for the move', () => {
    const { editor, store, side } = setup(null);
    store.newColumn([{ head: 'end', body: [] }], 'top', 'right');
    expect(ids(editor)).toEqual(['top', 'end', 'a', 'a2', 'b']);
    const layout = store.layout();
    const groupId = layout.blocks.top?.groupId ?? '';
    expect(groupId).toMatch(/^cg-[a-z0-9]{1,6}$/);
    expect(layout).toEqual({ blocks: { top: { groupId, columnIndex: 0, orderInColumn: 0 }, end: { groupId, columnIndex: 1, orderInColumn: 0 } }, groups: { [groupId]: { columnCount: 2, columnWidths: [0.5, 0.5] } } });
    expect(side.saves).toBe(1);
    undo(editor);
    expect(ids(editor)).toEqual(['top', 'a', 'a2', 'b', 'end']);
  });

  it('beside a block in a group: a new column there; a block of the same group changes nothing', () => {
    const { editor, store } = setup();
    store.newColumn([{ head: 'a2', body: [] }], 'b', 'right');
    expect(store.layout()).toBe(LAYOUT);
    store.newColumn([{ head: 'end', body: [] }], 'b', 'left');
    expect(store.layout().blocks.end).toEqual({ groupId: 'cg-1', columnIndex: 1, orderInColumn: 0 });
    expect(store.layout().blocks.b?.columnIndex).toBe(2);
    expect(ids(editor)).toEqual(['top', 'a', 'a2', 'end', 'b']);
  });

  it('into a column above a block: stacked there in order, moved into the group in the page', () => {
    const { editor, store } = setup();
    store.insertInto(['top'], 'b', 'cg-1', 1, 'above');
    expect(store.layout().blocks.top).toEqual({ groupId: 'cg-1', columnIndex: 1, orderInColumn: 0 });
    expect(store.layout().blocks.b?.orderInColumn).toBe(1);
    // Yoopta's moveBlock(top, order of b): the block ends at b's index, so from above it lands just after b.
    expect(ids(editor)).toEqual(['a', 'a2', 'b', 'top', 'end']);
  });

  it('a toggle with its body beside a block: the body follows the toggle into its column, in order, one Undo', () => {
    const { editor, store } = setup(null);
    // The store takes units as the drag hands them (toggleUnits): a head and the body lines that follow it.
    store.newColumn([{ head: 'b', body: ['end'] }], 'top', 'right');
    expect(ids(editor)).toEqual(['top', 'b', 'end', 'a', 'a2']);
    const layout = store.layout();
    const groupId = layout.blocks.top?.groupId ?? '';
    expect(layout.blocks).toEqual({
      top: { groupId, columnIndex: 0, orderInColumn: 0 },
      b: { groupId, columnIndex: 1, orderInColumn: 0 },
      end: { groupId, columnIndex: 1, orderInColumn: 1 },
    });
    undo(editor);
    expect(ids(editor)).toEqual(['top', 'a', 'a2', 'b', 'end']);
  });

  it('out of the columns above the group: before its first block left', () => {
    const { editor, store } = setup();
    Transforms.moveNodes(editor, { at: [3], to: [4] });
    store.removeFrom(['b'], true);
    expect(store.layout()).toEqual({ blocks: {}, groups: {} });
    expect(ids(editor)).toEqual(['top', 'b', 'a', 'a2', 'end']);
  });
});

describe('the slash menu\'s "Columns"', () => {
  it('takes an empty line\'s place with two paragraphs side by side, the caret at the start of the first', () => {
    const { editor, store, change } = setup(null);
    const empty = paragraphBlock();
    change(() => Transforms.insertNodes(editor, empty, { at: [5] }));
    change(() => insertColumns(editor, 5));
    expect(editor.children.length).toBe(7);
    const [left, right] = ids(editor).slice(5);
    expect(store.layout().blocks[left ?? '']).toMatchObject({ columnIndex: 0 });
    expect(store.layout().blocks[right ?? '']).toMatchObject({ columnIndex: 1 });
    expect(editor.selection?.anchor).toEqual({ path: [5, 0, 0], offset: 0 });
    expect(ids(editor)).not.toContain(empty.blockId);
  });

  it('goes under a line with text, and is not offered inside a column', () => {
    const { editor, store } = setup();
    insertColumns(editor, 0);
    expect(ids(editor)[0]).toBe('top');
    expect(editor.children.length).toBe(7);
    expect(store.inColumn('a')).toBe(true);
    const offered = (blockId: string) => slashItems('columns', [], { editor, blockId }).some((item) => item.title === 'Columns');
    expect(offered('top')).toBe(true);
    expect(offered('a')).toBe(false);
  });
});

describe('the stored document', () => {
  it('reads back exactly as stored when nothing changed the layout, and with the new layout after a change', () => {
    const { editor, side, doc, change } = setup();
    expect(slateToBlockMap(editor.children, side.sidecar, doc)).toEqual(doc);
    change(() => Transforms.insertNodes(editor, paragraphBlock('n'), { at: [4] }));
    const after = slateToBlockMap(editor.children, side.sidecar, doc);
    const fresh = ids(editor)[4] ?? '';
    expect((after[ROW_LAYOUT_KEY] as ColumnsMetadata).blocks[fresh]).toEqual({ groupId: 'cg-1', columnIndex: 1, orderInColumn: 1 });
    // The blocks that did not move keep their stored orders.
    expect((after.b as { meta: { order: number } }).meta.order).toBe(3);
  });
});
