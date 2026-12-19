/**
 * @file remote.test.ts
 * @description A document from another device applied to an open page: text typed elsewhere in the caret's block keeps the caret
 * on its character, blocks added, removed and moved around it leave it in its text, a block whose shape changed is replaced with
 * the caret at its offset, voids and wrapper keys follow, the result reads back as the incoming document, and none of it is undone.
 */
import { describe, expect, it } from 'vitest';
import { createEditor, Editor, Node, Transforms } from 'slate';
import { withHistory } from 'slate-history';
import { blockMapToSlate, slateToBlockMap, type BlockMap } from './adapter';
import { applyRemote } from './remote';
import { isBlockElement } from './types';
import { withBlocks } from './withBlocks';

type Line = [id: string, type: string, text: string];
const ELEMENT: Record<string, string> = { Paragraph: 'paragraph', HeadingOne: 'heading-one', BulletedList: 'bulleted-list' };

function docOf(lines: Line[]): BlockMap {
  return Object.fromEntries(
    lines.map(([id, type, text], order) => [id, { id, type, meta: { order, depth: 0 }, value: [{ id: `${id}-e`, type: ELEMENT[type] ?? 'paragraph', children: [{ text }], props: { nodeType: 'block' } }] }]),
  );
}

function editorOf(doc: BlockMap) {
  const editor = withBlocks(withHistory(createEditor()));
  editor.children = blockMapToSlate(doc).nodes;
  return editor;
}

const texts = (editor: Editor) => editor.children.filter(isBlockElement).map((b) => [b.blockId, Node.string(b)]);
/** The caret as block id and the text after it in that block. */
function caretAt(editor: Editor): [string, string] {
  const point = editor.selection?.anchor;
  const index = point?.path[0];
  const block = index === undefined ? undefined : editor.children[index];
  if (!point || index === undefined || !isBlockElement(block)) return ['', ''];
  return [block.blockId, Editor.string(editor, { anchor: point, focus: Editor.end(editor, [index]) })];
}

describe('applyRemote', () => {
  it('patches text typed before the caret in its block, and the caret stays on its character', () => {
    const editor = editorOf(docOf([['a', 'Paragraph', 'hello world']]));
    Transforms.select(editor, { path: [0, 0, 0], offset: 6 });
    applyRemote(editor, blockMapToSlate(docOf([['a', 'Paragraph', 'oh hello world']])).nodes);
    expect(texts(editor)).toEqual([['a', 'oh hello world']]);
    expect(caretAt(editor)).toEqual(['a', 'world']);
  });

  it('adds, removes and moves blocks around the caret, which stays in its text', () => {
    const editor = editorOf(docOf([['a', 'Paragraph', 'one'], ['b', 'Paragraph', 'two'], ['c', 'Paragraph', 'three']]));
    Transforms.select(editor, { path: [1, 0, 0], offset: 1 });
    applyRemote(editor, blockMapToSlate(docOf([['c', 'Paragraph', 'three'], ['n', 'Paragraph', 'new'], ['b', 'Paragraph', 'two']])).nodes);
    expect(texts(editor)).toEqual([['c', 'three'], ['n', 'new'], ['b', 'two']]);
    expect(caretAt(editor)).toEqual(['b', 'wo']);
  });

  it('changes a block type and marks in place, and replaces a block whose shape changed with the caret at its offset', () => {
    const editor = editorOf(docOf([['a', 'Paragraph', 'title'], ['b', 'Paragraph', 'plain words']]));
    Transforms.select(editor, { path: [1, 0, 0], offset: 6 });
    const incoming = docOf([['a', 'HeadingOne', 'title'], ['b', 'Paragraph', '']]);
    (incoming.b as { value: Array<{ children: unknown[] }> }).value[0] = { id: 'b-e', type: 'paragraph', props: { nodeType: 'block' }, children: [{ text: 'plain ' }, { text: 'words', bold: true }] } as never;
    applyRemote(editor, blockMapToSlate(incoming).nodes);
    expect(slateToBlockMap(editor.children)).toEqual(incoming);
    expect(caretAt(editor)).toEqual(['b', 'words']);
  });

  it('keeps void blocks untouched unless they changed, and swaps a block between text and void', () => {
    const divider = { id: 'd', type: 'Divider', meta: { order: 1, depth: 0 }, value: [{ id: 'd-e', type: 'divider', props: { nodeType: 'void' }, children: [{ text: '' }] }] };
    const editor = editorOf({ ...docOf([['a', 'Paragraph', 'x']]), d: divider });
    const table = { id: 'd', type: 'AdvancedTable', meta: { order: 1, depth: 0 }, value: [{ id: 't', type: 'table', children: [{ text: '' }] }] };
    const incoming = { ...docOf([['a', 'Paragraph', 'x']]), d: table };
    applyRemote(editor, blockMapToSlate(incoming).nodes);
    expect(slateToBlockMap(editor.children)).toEqual(incoming);
  });

  it('reads back as the incoming document and leaves the history alone', () => {
    const editor = editorOf(docOf([['a', 'Paragraph', 'one']]));
    Transforms.select(editor, { path: [0, 0, 0], offset: 3 });
    editor.insertText('!');
    const incoming = docOf([['a', 'Paragraph', 'one!'], ['b', 'BulletedList', 'item']]);
    applyRemote(editor, blockMapToSlate(incoming).nodes);
    expect(slateToBlockMap(editor.children)).toEqual(incoming);
    editor.undo();
    expect(texts(editor)).toEqual([['a', 'one'], ['b', 'item']]);
  });
});
