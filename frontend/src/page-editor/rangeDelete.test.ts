/**
 * @file rangeDelete.test.ts
 * @description A selection from a block's start into a later block, removed: ending at a block's start keeps that block whole, ending inside it keeps the rest with its kind, ending at a
 * block's end removes the blocks whole (a whole page leaves one empty paragraph); one undo step. A selection that starts inside a
 * block stays Slate's.
 */
import { describe, expect, it } from 'vitest';
import { createEditor, Editor, Node, Transforms } from 'slate';
import { withHistory } from 'slate-history';
import { blockMapToSlate } from './adapter';
import { isBlockElement } from './types';
import { withBlocks } from './withBlocks';

const ELEMENT: Record<string, string> = { Paragraph: 'paragraph', HeadingTwo: 'heading-two', BulletedList: 'bulleted-list' };

function editorOf(lines: Array<[type: string, text: string]>) {
  const doc: Record<string, unknown> = {};
  lines.forEach(([type, text], order) => {
    const id = `b${order}`;
    doc[id] = type === 'Divider'
      ? { id, type, meta: { order, depth: 0 }, value: [{ id: `${id}-e`, type: 'divider', props: { nodeType: 'void' }, children: [{ text: '' }] }] }
      : { id, type, meta: { order, depth: 0 }, value: [{ id: `${id}-e`, type: ELEMENT[type], props: { nodeType: 'block' }, children: [{ text }] }] };
  });
  const editor = withBlocks(withHistory(createEditor()));
  editor.children = blockMapToSlate(doc).nodes;
  return editor;
}

const summary = (editor: Editor) => editor.children.filter(isBlockElement).map((b) => [b.blockType, Node.string(b)]);
const PAGE: Array<[string, string]> = [['HeadingTwo', 'Section 0'], ['Paragraph', 'one'], ['Divider', ''], ['HeadingTwo', 'Section 1'], ['BulletedList', 'item two']];

describe('deleting a selection from a block start', () => {
  it('to the start of a later block (Ctrl+Shift+Home there, Backspace) removes the blocks before it and keeps it whole', () => {
    const editor = editorOf(PAGE);
    Transforms.select(editor, { anchor: { path: [3, 0, 0], offset: 0 }, focus: Editor.start(editor, []) });
    editor.deleteFragment({ direction: 'backward' });
    expect(summary(editor)).toEqual([['HeadingTwo', 'Section 1'], ['BulletedList', 'item two']]);
    expect(editor.selection?.anchor).toEqual(Editor.start(editor, [0]));
    editor.undo();
    expect(summary(editor)).toEqual(PAGE);
  });

  it('into a later block keeps the rest of that block with its kind', () => {
    const editor = editorOf(PAGE);
    Transforms.select(editor, { anchor: Editor.start(editor, [1]), focus: { path: [4, 0, 0], offset: 5 } });
    editor.deleteFragment();
    expect(summary(editor)).toEqual([['HeadingTwo', 'Section 0'], ['BulletedList', 'two']]);
    expect(editor.selection?.anchor).toEqual(Editor.start(editor, [1]));
  });

  it('to the end of a later block removes the blocks whole, the caret at the end of the block before', () => {
    const editor = editorOf(PAGE);
    Transforms.select(editor, { anchor: Editor.start(editor, [1]), focus: Editor.end(editor, [3]) });
    editor.deleteFragment();
    expect(summary(editor)).toEqual([['HeadingTwo', 'Section 0'], ['BulletedList', 'item two']]);
    expect(editor.selection?.anchor).toEqual(Editor.end(editor, [0]));
  });

  it('over the whole page leaves one empty paragraph', () => {
    const editor = editorOf(PAGE);
    Transforms.select(editor, { anchor: Editor.start(editor, []), focus: Editor.end(editor, []) });
    editor.deleteFragment();
    expect(summary(editor)).toEqual([['Paragraph', '']]);
    expect(editor.selection?.anchor).toEqual(Editor.start(editor, []));
  });

  it('leaves a selection that starts inside a block to Slate: the first block keeps its kind', () => {
    const editor = editorOf(PAGE);
    Transforms.select(editor, { anchor: { path: [0, 0, 0], offset: 7 }, focus: { path: [4, 0, 0], offset: 5 } });
    editor.deleteFragment();
    expect(summary(editor)).toEqual([['HeadingTwo', 'Sectiontwo']]);
  });
});
