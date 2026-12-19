/**
 * @file blockOps.test.ts
 * @description The block chrome's changes on a headless editor: a block of a type where the slash menu was (an empty line becomes
 * it and keeps its id; after text a new block goes below; a divider takes the empty line's place and the line moves under it),
 * moving a run to a gap and by one place (ids and depths kept, one Undo step each), duplicating with fresh ids, removing (the
 * caret above, a page never empty, a replacement line) and turning a run into another kind.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { Editor, Node, Transforms } from 'slate';
import { HistoryEditor } from 'slate-history';
import { createBlockEditor } from '../createBlockEditor';
import { isBlockElement, type BlockElement } from '../types';
import { duplicateRun, insertBlockOfType, moveRunBy, moveRunTo, removeRun, turnRunInto } from './blockOps';

const line = (blockId: string, text: string, blockType = 'Paragraph', depth = 0): BlockElement => ({
  type: 'block',
  blockId,
  blockType,
  depth,
  // Slate interop: the content element in the kernel's shape.
  children: [{ id: `${blockId}-e`, type: blockType === 'Paragraph' ? 'paragraph' : 'heading-two', props: { nodeType: 'block' }, children: [{ text }] } as unknown as Node as never],
});

function undo(editor: Editor) {
  if (!HistoryEditor.isHistoryEditor(editor)) throw new Error('no history');
  HistoryEditor.undo(editor);
}

function page(...blocks: BlockElement[]) {
  const editor = createBlockEditor();
  editor.children = blocks;
  Transforms.select(editor, Editor.end(editor, [0]));
  return editor;
}

const ids = (editor: Editor) => editor.children.map((node) => (isBlockElement(node) ? node.blockId : '?'));
const texts = (editor: Editor) => editor.children.map((node) => Node.string(node));
const types = (editor: Editor) => editor.children.map((node) => (isBlockElement(node) ? node.blockType : '?'));
const caretIndex = (editor: Editor) => editor.selection?.anchor.path[0];

describe('insertBlockOfType', () => {
  it('turns an empty line into the type, keeping its id, with the caret in it', () => {
    const editor = page(line('a', 'one'), line('b', ''));
    insertBlockOfType(editor, [1], 'HeadingTwo');
    expect(types(editor)).toEqual(['Paragraph', 'HeadingTwo']);
    expect(ids(editor)).toEqual(['a', 'b']);
    expect(caretIndex(editor)).toBe(1);
  });

  it('puts a new block under a line with text, at its depth', () => {
    const editor = page(line('a', 'one', 'Paragraph', 2));
    insertBlockOfType(editor, [0], 'BulletedList');
    expect(types(editor)).toEqual(['Paragraph', 'BulletedList']);
    expect((editor.children[1] as BlockElement).depth).toBe(2);
    expect(caretIndex(editor)).toBe(1);
  });

  it('puts a divider in an empty line\'s place and the line, a paragraph, under it with the caret', () => {
    const editor = page(line('a', 'one'), line('b', '', 'HeadingTwo'));
    insertBlockOfType(editor, [1], 'Divider');
    expect(types(editor)).toEqual(['Paragraph', 'Divider', 'Paragraph']);
    expect(ids(editor)[2]).toBe('b');
    expect(caretIndex(editor)).toBe(2);
  });

  it('puts a divider and a new line under a line with text', () => {
    const editor = page(line('a', 'one'));
    insertBlockOfType(editor, [0], 'Divider');
    expect(types(editor)).toEqual(['Paragraph', 'Divider', 'Paragraph']);
    expect(caretIndex(editor)).toBe(2);
  });

  it('a divider made in a toggle\'s body stays in it, as the line under it does (Drift: the new block keeps the indent)', () => {
    for (const text of ['', 'body']) {
      const editor = page(line('t', 'Toggle'), line('b', text, 'Paragraph', 1));
      insertBlockOfType(editor, [1], 'Divider');
      expect(editor.children.map((node) => (isBlockElement(node) ? node.depth : -1))).toEqual(text ? [0, 1, 1, 1] : [0, 1, 1]);
    }
  });
});

describe('moving runs', () => {
  const abcde = () => page(line('a', 'A'), line('b', 'B'), line('c', 'C', 'Paragraph', 1), line('d', 'D'), line('e', 'E'));

  it('moves a run up to a gap and down to a gap, keeping ids and depths', () => {
    const up = abcde();
    expect(moveRunTo(up, { from: 2, to: 3 }, 0)).toBe(true);
    expect(ids(up)).toEqual(['c', 'd', 'a', 'b', 'e']);
    expect((up.children[0] as BlockElement).depth).toBe(1);
    const down = abcde();
    expect(moveRunTo(down, { from: 0, to: 1 }, 4)).toBe(true);
    expect(ids(down)).toEqual(['c', 'd', 'a', 'b', 'e']);
    const end = abcde();
    expect(moveRunTo(end, { from: 1, to: 1 }, 5)).toBe(true);
    expect(ids(end)).toEqual(['a', 'c', 'd', 'e', 'b']);
  });

  it('does nothing for a gap inside or next to the run', () => {
    for (const gap of [1, 2, 3]) {
      const editor = abcde();
      expect(moveRunTo(editor, { from: 1, to: 2 }, gap)).toBe(false);
      expect(ids(editor)).toEqual(['a', 'b', 'c', 'd', 'e']);
    }
  });

  it('moves by one place, not past the edges, and one Undo takes each move back', () => {
    const editor = abcde();
    editor.insertText('!');
    expect(moveRunBy(editor, { from: 0, to: 0 }, -1)).toBe(false);
    expect(moveRunBy(editor, { from: 0, to: 1 }, 1)).toBe(true);
    expect(ids(editor)).toEqual(['c', 'a', 'b', 'd', 'e']);
    expect(moveRunBy(editor, { from: 1, to: 2 }, 1)).toBe(true);
    expect(ids(editor)).toEqual(['c', 'd', 'a', 'b', 'e']);
    expect(moveRunBy(editor, { from: 4, to: 4 }, 1)).toBe(false);
    undo(editor);
    expect(ids(editor)).toEqual(['c', 'a', 'b', 'd', 'e']);
    undo(editor);
    expect(ids(editor)).toEqual(['a', 'b', 'c', 'd', 'e']);
    // The typing before the moves is its own step.
    expect(texts(editor)[0]).toBe('A!');
  });
});

describe('duplicate, remove, turn into', () => {
  it('duplicates a run under itself with fresh block and element ids', () => {
    const editor = page(line('a', 'A'), line('b', 'B'), line('c', 'C'));
    duplicateRun(editor, { from: 0, to: 1 });
    expect(texts(editor)).toEqual(['A', 'B', 'A', 'B', 'C']);
    const all = ids(editor);
    expect(new Set(all).size).toBe(5);
    const elementIds = editor.children.map((node) => (node as { children: Array<{ id?: string }> }).children[0]?.id);
    expect(new Set(elementIds).size).toBe(5);
    expect(caretIndex(editor)).toBe(3);
    undo(editor);
    expect(texts(editor)).toEqual(['A', 'B', 'C']);
  });

  it('removes a run with the caret at the end of the block above, or a replacement line', () => {
    const editor = page(line('a', 'A'), line('b', 'B'), line('c', 'C'));
    removeRun(editor, { from: 1, to: 2 });
    expect(texts(editor)).toEqual(['A']);
    expect(editor.selection?.anchor).toEqual(Editor.end(editor, [0]));

    const replaced = page(line('a', 'A'), line('b', 'B'), line('c', 'C'));
    removeRun(replaced, { from: 1, to: 1 }, true);
    expect(texts(replaced)).toEqual(['A', '', 'C']);
    expect(caretIndex(replaced)).toBe(1);

    const all = page(line('a', 'A'), line('b', 'B'));
    removeRun(all, { from: 0, to: 1 });
    expect(texts(all)).toEqual(['']);
    expect(types(all)).toEqual(['Paragraph']);
  });

  it('turns the text blocks of a run into a kind, keeping ids and text, in one step', () => {
    const editor = page(line('a', 'A'), line('b', 'B'), line('c', 'C'));
    turnRunInto(editor, { from: 0, to: 1 }, 'BulletedList');
    expect(types(editor)).toEqual(['BulletedList', 'BulletedList', 'Paragraph']);
    expect(ids(editor)).toEqual(['a', 'b', 'c']);
    undo(editor);
    expect(types(editor)).toEqual(['Paragraph', 'Paragraph', 'Paragraph']);
  });
});
