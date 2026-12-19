/**
 * @file saveGuard.test.ts
 * @description The save guard of the page: a block emptied by an edit (deleting its text, undoing the typing that filled
 * it, joining it away) may be saved; a document in which a block with text is empty although no operation reached it is refused,
 * and after a hand-over the blocks reached so far no longer count.
 */
import { describe, expect, it } from 'vitest';
import { createEditor, Editor, Transforms } from 'slate';
import { withHistory } from 'slate-history';
import { blockMapToSlate, slateToBlockMap, type BlockMap } from './adapter';
import { guardSaves } from './saveGuard';
import { withBlocks } from './withBlocks';

const block = (id: string, order: number, text: string) => ({ id, type: 'Paragraph', meta: { order, depth: 0 }, value: [{ id: `${id}-e`, type: 'paragraph', children: [{ text }], props: { nodeType: 'block' } }] });

function setup() {
  const stored: BlockMap = { a: block('a', 0, 'alpha'), b: block('b', 1, 'bravo') };
  const editor = withHistory(withBlocks(createEditor()));
  editor.children = blockMapToSlate(stored).nodes;
  return { editor, stored, guard: guardSaves(editor) };
}

/** `doc` with block `id`'s text replaced, as a faulty read of the editor would give it. */
function emptied(doc: BlockMap, id: string): BlockMap {
  return { ...doc, [id]: block(id, 1, '') };
}

describe('the save guard', () => {
  it('lets a block emptied by deleting its text be saved', () => {
    const { editor, stored, guard } = setup();
    Transforms.delete(editor, { at: { anchor: Editor.start(editor, [1]), focus: Editor.end(editor, [1]) } });
    expect(guard.hollowed(stored, slateToBlockMap(editor.children, {}, stored))).toEqual([]);
  });

  it('refuses a document that empties a block no edit reached', () => {
    const { editor, stored, guard } = setup();
    Transforms.insertText(editor, '!', { at: Editor.end(editor, [0]) });
    const read = slateToBlockMap(editor.children, {}, stored);
    expect(guard.hollowed(stored, emptied(read, 'b'))).toEqual(['b']);
  });

  it('counts undo and a join as edits of the blocks they reach', () => {
    const { editor, stored, guard } = setup();
    Transforms.mergeNodes(editor, { at: [1] });
    expect(guard.hollowed(stored, slateToBlockMap(editor.children, {}, stored))).toEqual([]);
    editor.undo();
    expect(guard.hollowed(stored, emptied(slateToBlockMap(editor.children, {}, stored), 'b'))).toEqual([]);
  });

  it('forgets the blocks reached once the document is handed over', () => {
    const { editor, stored, guard } = setup();
    Transforms.insertText(editor, '!', { at: Editor.end(editor, [1]) });
    const saved = slateToBlockMap(editor.children, {}, stored);
    guard.reset();
    expect(guard.hollowed(saved, emptied(saved, 'b'))).toEqual(['b']);
  });
});
