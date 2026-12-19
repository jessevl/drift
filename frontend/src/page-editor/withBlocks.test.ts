/**
 * @file withBlocks.test.ts
 * @description The block behaviour on one headless editor: Enter (split with a new id, heading to paragraph, list, quote and
 * callout exits, `---`, the ``` fence, code lines), Backspace and Delete at the edges (join whatever the type and depth, an empty code block back to a paragraph, voids),
 * Tab depth, the markdown shortcuts on Space, undo and redo of a split, and the normaliser (unique ids, one element per block, no block inside a block).
 */
import { describe, expect, it } from 'vitest';
import { createEditor, Editor, Node, Transforms, type Descendant } from 'slate';
import { withHistory } from 'slate-history';
import { blockMapToSlate, slateToBlockMap } from './adapter';
import { indentBlocks } from './commands';
import { isBlockElement, type BlockElement, type ContentElement } from './types';
import { withBlocks } from './withBlocks';

type Line = [type: string, text: string, depth?: number];
const ELEMENT: Record<string, string> = {
  Paragraph: 'paragraph', HeadingOne: 'heading-one', HeadingTwo: 'heading-two', BulletedList: 'bulleted-list', NumberedList: 'numbered-list',
  TodoList: 'todo-list', Blockquote: 'blockquote', Callout: 'callout', Code: 'code', Toggle: 'toggle',
};

function editorOf(lines: Line[]) {
  const doc: Record<string, unknown> = {};
  lines.forEach(([type, text, depth = 0], order) => {
    const id = `b${order}`;
    doc[id] = type === 'Divider'
      ? { id, type, meta: { order, depth }, value: [{ id: `${id}-e`, type: 'divider', props: { nodeType: 'void' }, children: [{ text: '' }] }] }
      : { id, type, meta: { order, depth }, value: [{ id: `${id}-e`, type: ELEMENT[type], props: { nodeType: 'block' }, children: [{ text }] }] };
  });
  const editor = withBlocks(withHistory(createEditor()));
  editor.children = blockMapToSlate(doc).nodes;
  return editor;
}

const blocks = (editor: Editor): BlockElement[] => editor.children.filter(isBlockElement);
const summary = (editor: Editor) => blocks(editor).map((b) => [b.blockType, Node.string(b), b.depth]);
const ids = (editor: Editor) => blocks(editor).map((b) => b.blockId);
/** Puts the caret in block `index` at `offset` (or its end). */
function caret(editor: Editor, index: number, offset?: number) {
  const point = offset === undefined ? Editor.end(editor, [index]) : { path: [index, 0, 0], offset };
  Transforms.select(editor, point);
}

describe('Enter', () => {
  it('splits a block; the second half is a new block with a new id and a new element id', () => {
    const editor = editorOf([['Paragraph', 'helloworld']]);
    caret(editor, 0, 5);
    editor.insertBreak();
    expect(summary(editor)).toEqual([['Paragraph', 'hello', 0], ['Paragraph', 'world', 0]]);
    const [first, second] = blocks(editor);
    expect(first?.blockId).toBe('b0');
    expect(second?.blockId).not.toBe('b0');
    expect((second?.children[0] as { id?: string }).id).not.toBe('b0-e');
    expect(editor.selection?.anchor.path[0]).toBe(1);
  });

  it('keeps the text and its id when pressed at the start of a line, and opens an empty line above', () => {
    const editor = editorOf([['Paragraph', 'text']]);
    caret(editor, 0, 0);
    editor.insertBreak();
    expect(summary(editor)).toEqual([['Paragraph', '', 0], ['Paragraph', 'text', 0]]);
    expect(ids(editor)[1]).toBe('b0');
    expect(editor.selection?.anchor.path[0]).toBe(1);
  });

  it('starts a paragraph after the end of a heading, and keeps the list type and depth in a list', () => {
    const editor = editorOf([['HeadingOne', 'Title'], ['BulletedList', 'item', 2]]);
    caret(editor, 0);
    editor.insertBreak();
    caret(editor, 2);
    editor.insertBreak();
    expect(summary(editor)).toEqual([['HeadingOne', 'Title', 0], ['Paragraph', '', 0], ['BulletedList', 'item', 2], ['BulletedList', '', 2]]);
  });

  it('outdents an empty nested list item, and makes an outer one a paragraph', () => {
    const editor = editorOf([['NumberedList', '', 1]]);
    caret(editor, 0);
    editor.insertBreak();
    expect(summary(editor)).toEqual([['NumberedList', '', 0]]);
    editor.insertBreak();
    expect(summary(editor)).toEqual([['Paragraph', '', 0]]);
    expect(ids(editor)).toEqual(['b0']);
  });

  it('turns an empty quote or callout back into a paragraph', () => {
    const editor = editorOf([['Blockquote', ''], ['Callout', '']]);
    caret(editor, 0);
    editor.insertBreak();
    caret(editor, 1);
    editor.insertBreak();
    expect(summary(editor)).toEqual([['Paragraph', '', 0], ['Paragraph', '', 0]]);
  });

  it('unchecks the new to-do', () => {
    const editor = editorOf([['TodoList', 'done']]);
    Transforms.setNodes<ContentElement>(editor, { props: { nodeType: 'block', checked: true } }, { at: [0, 0] });
    caret(editor, 0);
    editor.insertBreak();
    expect((blocks(editor)[1]?.children[0] as { props?: { checked?: boolean } }).props?.checked).toBe(false);
  });

  it('makes --- a divider, the caret staying in the emptied line below it', () => {
    const editor = editorOf([['Paragraph', '---']]);
    caret(editor, 0);
    editor.insertBreak();
    expect(summary(editor)).toEqual([['Divider', '', 0], ['Paragraph', '', 0]]);
    expect(ids(editor)[1]).toBe('b0');
    expect(editor.selection?.anchor.path[0]).toBe(1);
    expect(editor.isVoid(blocks(editor)[0] as BlockElement)).toBe(true);
  });

  it('makes a ``` fence a code block with its language, and Enter in code is a line break', () => {
    const editor = editorOf([['Paragraph', '```ts']]);
    caret(editor, 0);
    editor.insertBreak();
    expect(summary(editor)).toEqual([['Code', '', 0]]);
    expect((blocks(editor)[0]?.children[0] as { props?: { language?: string } }).props?.language).toBe('ts');
    editor.insertText('a');
    editor.insertBreak();
    editor.insertText('b');
    expect(summary(editor)).toEqual([['Code', 'a\nb', 0]]);
  });

  it('is undone in one step, the caret back at the end of the line', () => {
    const editor = editorOf([['Paragraph', 'line']]);
    caret(editor, 0);
    editor.insertBreak();
    editor.insertText('x');
    editor.undo();
    editor.undo();
    expect(summary(editor)).toEqual([['Paragraph', 'line', 0]]);
    expect(editor.selection?.anchor).toEqual({ path: [0, 0, 0], offset: 4 });
    editor.redo();
    expect(blocks(editor)).toHaveLength(2);
  });

  it('keeps the new id through undo and redo', () => {
    const editor = editorOf([['Paragraph', 'ab']]);
    caret(editor, 0, 1);
    editor.insertBreak();
    const made = ids(editor)[1];
    editor.undo();
    editor.redo();
    expect(ids(editor)[1]).toBe(made);
  });

  it('over a selection inside one block removes it, then splits there', () => {
    const editor = editorOf([['Paragraph', 'abcdef']]);
    Transforms.select(editor, { anchor: { path: [0, 0, 0], offset: 2 }, focus: { path: [0, 0, 0], offset: 4 } });
    editor.insertBreak();
    expect(summary(editor)).toEqual([['Paragraph', 'ab', 0], ['Paragraph', 'ef', 0]]);
  });

  it('over a selection across blocks removes it and splits nothing (Drift), the caret at the join, in one undo step', () => {
    const editor = editorOf([['HeadingOne', 'Title'], ['Paragraph', 'middle'], ['Paragraph', 'tail end']]);
    Transforms.select(editor, { anchor: { path: [0, 0, 0], offset: 2 }, focus: { path: [2, 0, 0], offset: 5 } });
    editor.insertBreak();
    expect(summary(editor)).toEqual([['HeadingOne', 'Tiend', 0]]);
    expect(editor.selection?.anchor).toEqual({ path: [0, 0, 0], offset: 2 });
    editor.undo();
    expect(summary(editor)).toEqual([['HeadingOne', 'Title', 0], ['Paragraph', 'middle', 0], ['Paragraph', 'tail end', 0]]);
    Transforms.select(editor, { anchor: { path: [1, 0, 0], offset: 3 }, focus: { path: [0, 0, 0], offset: 5 } });
    editor.insertSoftBreak();
    expect(summary(editor)).toEqual([['HeadingOne', 'Titledle', 0], ['Paragraph', 'tail end', 0]]);
  });
});

describe('Shift+Enter', () => {
  it('breaks the line inside the block', () => {
    const editor = editorOf([['Paragraph', 'ab']]);
    caret(editor, 0, 1);
    editor.insertSoftBreak();
    expect(summary(editor)).toEqual([['Paragraph', 'a\nb', 0]]);
  });

  it('leaves a code block for the empty paragraph after it, or a new one', () => {
    const editor = editorOf([['Code', 'x'], ['Paragraph', ''], ['Code', 'y']]);
    caret(editor, 0);
    editor.insertSoftBreak();
    expect(editor.selection?.anchor.path[0]).toBe(1);
    caret(editor, 2);
    editor.insertSoftBreak();
    expect(summary(editor)).toEqual([['Code', 'x', 0], ['Paragraph', '', 0], ['Code', 'y', 0], ['Paragraph', '', 0]]);
    expect(editor.selection?.anchor.path[0]).toBe(3);
  });
});

describe('Backspace and Delete', () => {
  it('makes an empty code block a paragraph, and joins one with text to the line above', () => {
    const editor = editorOf([['Code', ''], ['Paragraph', 'a'], ['Code', 'b']]);
    caret(editor, 0, 0);
    editor.deleteBackward('character');
    expect(summary(editor)[0]).toEqual(['Paragraph', '', 0]);
    caret(editor, 2, 0);
    editor.deleteBackward('character');
    expect(summary(editor)).toEqual([['Paragraph', '', 0], ['Paragraph', 'ab', 0]]);
  });

  it('joins a paragraph to the block above, keeping the upper id and marks, the caret where they meet', () => {
    const editor = editorOf([['HeadingTwo', 'Head'], ['Paragraph', 'tail']]);
    Transforms.insertNodes(editor, { text: ' bold', bold: true } as Descendant, { at: [1, 0, 1] });
    caret(editor, 1, 0);
    editor.deleteBackward('character');
    expect(summary(editor)).toEqual([['HeadingTwo', 'Headtail bold', 0]]);
    expect(ids(editor)).toEqual(['b0']);
    expect(editor.selection?.anchor.offset).toBe(4);
    editor.insertText('X');
    expect(Node.string(editor)).toBe('HeadXtail bold');
  });

  it('joins a heading, quote, callout or list item at any depth to the block above, which keeps its type and depth (as Drift\'s editor)', () => {
    for (const [type, depth] of [['HeadingOne', 0], ['Blockquote', 0], ['Callout', 0], ['BulletedList', 1], ['NumberedList', 0], ['TodoList', 2], ['Paragraph', 1]] as const) {
      const editor = editorOf([['BulletedList', 'a', 1], [type, 'b', depth]]);
      caret(editor, 1, 0);
      editor.deleteBackward('character');
      expect(summary(editor)).toEqual([['BulletedList', 'ab', 1]]);
      editor.insertText('X');
      expect(Node.string(editor)).toBe('aXb');
    }
  });

  it('removes an empty heading or list item into the end of the block above; the first block stays as it is', () => {
    const editor = editorOf([['HeadingTwo', 'top', 0], ['Paragraph', 'a'], ['HeadingOne', ''], ['TodoList', '', 1]]);
    caret(editor, 3, 0);
    editor.deleteBackward('character');
    caret(editor, 2, 0);
    editor.deleteBackward('character');
    expect(summary(editor)).toEqual([['HeadingTwo', 'top', 0], ['Paragraph', 'a', 0]]);
    expect(editor.selection?.anchor).toEqual({ path: [1, 0, 0], offset: 1 });
    caret(editor, 0, 0);
    editor.deleteBackward('character');
    expect(summary(editor)).toEqual([['HeadingTwo', 'top', 0], ['Paragraph', 'a', 0]]);
  });

  it('selects a divider above first, then removes it', () => {
    const editor = editorOf([['Paragraph', 'a'], ['Divider', ''], ['Paragraph', 'b']]);
    caret(editor, 2, 0);
    editor.deleteBackward('character');
    expect(editor.selection?.anchor.path[0]).toBe(1);
    expect(blocks(editor)).toHaveLength(3);
    editor.deleteBackward('character');
    expect(summary(editor)).toEqual([['Paragraph', 'a', 0], ['Paragraph', 'b', 0]]);
  });

  it('removes an empty line under a divider', () => {
    const editor = editorOf([['Divider', ''], ['Paragraph', '']]);
    caret(editor, 1, 0);
    editor.deleteBackward('character');
    expect(summary(editor)).toEqual([['Divider', '', 0]]);
  });

  it('Delete at the end joins the next block in', () => {
    const editor = editorOf([['Paragraph', 'a'], ['Paragraph', 'b']]);
    caret(editor, 0);
    editor.deleteForward('character');
    expect(summary(editor)).toEqual([['Paragraph', 'ab', 0]]);
  });

  it('a selection across blocks deletes into one block with no empty wrapper left', () => {
    const editor = editorOf([['Paragraph', 'one'], ['Paragraph', 'two'], ['Paragraph', 'three']]);
    Transforms.insertNodes(editor, { text: 'X', bold: true } as Descendant, { at: [2, 0, 1] });
    Transforms.select(editor, { anchor: { path: [0, 0, 0], offset: 1 }, focus: { path: [2, 0, 0], offset: 2 } });
    editor.deleteFragment();
    expect(summary(editor)).toEqual([['Paragraph', 'oreeX', 0]]);
  });
});

describe('Tab and markdown shortcuts', () => {
  it('Tab and Shift+Tab change a list item depth; another block goes no deeper than the block above it, else the key is left to the page', () => {
    const editor = editorOf([['BulletedList', 'a'], ['Paragraph', 'p'], ['Paragraph', 'q']]);
    caret(editor, 0);
    expect(indentBlocks(editor, false)).toBe(true);
    expect(indentBlocks(editor, false)).toBe(true);
    expect(blocks(editor)[0]?.depth).toBe(2);
    expect(indentBlocks(editor, true)).toBe(true);
    expect(blocks(editor)[0]?.depth).toBe(1);
    caret(editor, 1);
    expect(indentBlocks(editor, false)).toBe(true);
    expect(blocks(editor)[1]?.depth).toBe(1);
    expect(indentBlocks(editor, false)).toBe(false);
    caret(editor, 2);
    expect(indentBlocks(editor, true)).toBe(false);
  });

  it('Tab and Shift+Tab move a selected divider into and out of a toggle\'s body by the same rule', () => {
    const editor = editorOf([['Toggle', 't'], ['Divider', ''], ['Paragraph', 'p', 1], ['Divider', '']]);
    Transforms.select(editor, Editor.start(editor, [1]));
    expect(indentBlocks(editor, false)).toBe(true);
    expect(indentBlocks(editor, false)).toBe(false);
    Transforms.select(editor, Editor.start(editor, [3]));
    expect(indentBlocks(editor, false)).toBe(true);
    expect(indentBlocks(editor, false)).toBe(false);
    expect(blocks(editor).map((b) => b.depth)).toEqual([0, 1, 1, 1]);
    expect(indentBlocks(editor, true)).toBe(true);
    expect(blocks(editor)[3]?.depth).toBe(0);
    expect(indentBlocks(editor, true)).toBe(false);
  });

  it.each([
    ['#', 'HeadingOne'], ['##', 'HeadingTwo'], ['###', 'HeadingThree'], ['-', 'BulletedList'], ['*', 'BulletedList'],
    ['1.', 'NumberedList'], ['[]', 'TodoList'], ['[ ]', 'TodoList'], ['>', 'Blockquote'], ['```', 'Code'],
  ])('"%s " typed at the end of a paragraph makes it a %s, the same block', (prefix, type) => {
    const editor = editorOf([['Paragraph', prefix]]);
    caret(editor, 0);
    editor.insertText(' ');
    expect(summary(editor)).toEqual([[type, '', 0]]);
    expect(ids(editor)).toEqual(['b0']);
  });

  it('applies a word at the start of a line with text after the caret, keeping that text (Yoopta\'s shortcuts, as Drift)', () => {
    const editor = editorOf([['Paragraph', '#rest']]);
    caret(editor, 0, 1);
    editor.insertText(' ');
    expect(summary(editor)).toEqual([['HeadingOne', 'rest', 0]]);
  });

  it('applies no shortcut to a word that is not at the line\'s start', () => {
    const editor = editorOf([['Paragraph', 'a#rest']]);
    caret(editor, 0, 2);
    editor.insertText(' ');
    expect(summary(editor)).toEqual([['Paragraph', 'a# rest', 0]]);
  });

  it('makes a bulleted item a to-do with "[ ] ", and a heading with "# " (Yoopta\'s words apply in any text block)', () => {
    const editor = editorOf([['BulletedList', '[ ]', 1], ['BulletedList', '#']]);
    caret(editor, 0);
    editor.insertText(' ');
    caret(editor, 1);
    editor.insertText(' ');
    expect(summary(editor)).toEqual([['TodoList', '', 1], ['HeadingOne', '', 0]]);
  });

  it('types a space normally elsewhere', () => {
    const editor = editorOf([['HeadingOne', '#']]);
    caret(editor, 0);
    editor.insertText(' ');
    expect(summary(editor)).toEqual([['HeadingOne', '# ', 0]]);
  });
});

describe('normalising', () => {
  it('gives a pasted block that repeats an id a new one', () => {
    const editor = editorOf([['Paragraph', 'a']]);
    const copy = JSON.parse(JSON.stringify(editor.children[0])) as Descendant;
    Transforms.insertNodes(editor, copy, { at: [1] });
    const [a, b] = ids(editor);
    expect(a).toBe('b0');
    expect(b).not.toBe('b0');
  });

  it('keeps every block a wrapper with one element, and round-trips after edits', () => {
    const editor = editorOf([['Paragraph', 'one'], ['BulletedList', 'two', 1]]);
    caret(editor, 0, 1);
    editor.insertBreak();
    editor.insertText('!');
    const out = slateToBlockMap(editor.children) as Record<string, { meta: { order: number; depth: number }; value: Array<{ type: string }> }>;
    expect(Object.values(out).map((b) => [b.meta.order, b.meta.depth, b.value.length, b.value[0]?.type])).toEqual([
      [0, 0, 1, 'paragraph'], [1, 0, 1, 'paragraph'], [2, 1, 1, 'bulleted-list'],
    ]);
    expect(blockMapToSlate(out).nodes.map((n) => n.blockId)).toEqual(ids(editor));
  });

  it('lifts whole blocks Slate pastes into a line out to the top level', () => {
    const source = editorOf([['HeadingOne', 'Title'], ['Paragraph', 'body']]);
    const fragment = JSON.parse(JSON.stringify(source.children)) as Descendant[];
    const cases = [
      ['', ['one', 'Title', 'body', 'three']],
      ['ab', ['one', 'abTitle', 'body', 'three']],
    ] as const;
    for (const [start, texts] of cases) {
      const editor = editorOf([['Paragraph', 'one'], ['Paragraph', start], ['Paragraph', 'three']]);
      caret(editor, 1);
      editor.insertFragment(fragment);
      expect(editor.children.every((node) => isBlockElement(node) && !node.children.some(isBlockElement))).toBe(true);
      expect(summary(editor).map(([, text]) => text)).toEqual(texts);
      expect(new Set(ids(editor)).size).toBe(ids(editor).length);
    }
  });
});
