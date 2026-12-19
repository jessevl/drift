/**
 * @file wordShortcuts.test.ts
 * @description The word shortcuts at a line's start (`# `, `h1 `, `p `, `divider `, `table `), checked against what Drift's
 * editor does with the same keys (probed in the browser 2026-12-16).
 */
import { describe, expect, it } from 'vitest';
import { createEditor, Editor, Node, Transforms } from 'slate';
import { withHistory } from 'slate-history';
import { blockMapToSlate } from './adapter';
import { isBlockElement, type BlockElement } from './types';
import { withBlocks } from './withBlocks';

const ELEMENT: Record<string, string> = { Paragraph: 'paragraph', HeadingOne: 'heading-one', BulletedList: 'bulleted-list', Code: 'code' };

function editorOf(type: string, text: string, depth = 0) {
  const doc = { b0: { id: 'b0', type, meta: { order: 0, depth }, value: [{ id: 'e0', type: ELEMENT[type], props: { nodeType: 'block' }, children: [{ text }] }] } };
  const editor = withBlocks(withHistory(createEditor()));
  editor.children = blockMapToSlate(doc).nodes;
  Transforms.select(editor, Editor.start(editor, [0]));
  return editor;
}

/** Types `keys` one by one at the caret, as a keyboard does. */
function type(editor: Editor, keys: string) {
  for (const key of keys) editor.insertText(key);
}

const summary = (editor: Editor) => editor.children.filter(isBlockElement).map((b: BlockElement) => `${b.blockType}:${Node.string(b)}`);
const caretIndex = (editor: Editor) => editor.selection?.anchor.path[0];

describe('word shortcuts at the start of a line', () => {
  it.each([
    ['Paragraph', '# ', 'HeadingOne'], ['Paragraph', 'h1 ', 'HeadingOne'], ['BulletedList', '# ', 'HeadingOne'], ['HeadingOne', '## ', 'HeadingTwo'],
    ['HeadingOne', 'p ', 'Paragraph'], ['Paragraph', '< ', 'Callout'], ['Paragraph', '[] ', 'TodoList'], ['Paragraph', '1. ', 'NumberedList'],
    ['Paragraph', '- ', 'BulletedList'], ['Paragraph', '> ', 'Blockquote'],
  ])('%s "Hello" with "%s" typed before it becomes %s "Hello", caret before the text', (from, keys, to) => {
    const editor = editorOf(from, 'Hello');
    type(editor, keys);
    expect(summary(editor)).toEqual([`${to}:Hello`]);
    expect(editor.selection?.anchor.offset).toBe(0);
  });

  it.each([['* '], ['``` '], ['+ ']])('"%s" before text stays text (Drift applies it only at the end of a line)', (keys) => {
    const editor = editorOf('Paragraph', 'Hello');
    type(editor, keys);
    expect(summary(editor)).toEqual([`Paragraph:${keys}Hello`]);
  });

  it('leaves a code block alone: "# " starts a comment there', () => {
    const editor = editorOf('Code', 'ls');
    type(editor, '# ');
    expect(summary(editor)).toEqual(['Code:# ls']);
  });

  it('puts a divider in place of an empty line, with the line under it taking the caret', () => {
    const editor = editorOf('Paragraph', '');
    type(editor, 'divider ');
    expect(summary(editor)).toEqual(['Divider:', 'Paragraph:']);
    expect(caretIndex(editor)).toBe(1);
  });

  it('puts a divider above a line that has text, keeping the text and the caret (Drift hid the text inside the divider)', () => {
    const editor = editorOf('Paragraph', 'Hello');
    type(editor, '--- ');
    expect(summary(editor)).toEqual(['Divider:', 'Paragraph:Hello']);
    expect(caretIndex(editor)).toBe(1);
    expect(editor.selection?.anchor.offset).toBe(0);
  });

  it('makes a table of an empty line, with the caret in it', () => {
    const editor = editorOf('Paragraph', '');
    type(editor, 'table ');
    expect(summary(editor).map((line) => line.split(':')[0])).toEqual(['AdvancedTable']);
    expect(caretIndex(editor)).toBe(0);
  });

  it('keeps the text when "table " is typed before it (Drift dropped it): the table goes above', () => {
    const editor = editorOf('Paragraph', 'Hello');
    type(editor, 'table ');
    expect(summary(editor).map((line) => line.split(':')[0])).toEqual(['AdvancedTable', 'Paragraph']);
    expect(summary(editor)[1]).toBe('Paragraph:Hello');
  });

  it.each([['toc ', 'TableOfContents'], ['bookmark ', 'Bookmark']])('"%s" on an empty line makes %s', (keys, to) => {
    const editor = editorOf('Paragraph', '');
    type(editor, keys);
    expect(summary(editor)).toEqual([`${to}:`, 'Paragraph:']);
  });

  it('keeps the depth of the line', () => {
    const editor = editorOf('BulletedList', 'Hello', 2);
    type(editor, 'h1 ');
    expect(editor.children.filter(isBlockElement).map((b) => [b.blockType, b.depth])).toEqual([['HeadingOne', 2]]);
  });
});
