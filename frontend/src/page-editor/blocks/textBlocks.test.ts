/**
 * @file textBlocks.test.ts
 * @description The toggle and the code block on one headless editor, with Drift's rules: `+` Space makes a toggle, Enter at its end
 * opens it with a line inside, Enter on an empty one makes a paragraph, Tab moves blocks into a toggle's body and Shift+Tab out;
 * the code block's Tab and Shift+Tab indent, Enter keeps the indent and leaves on two empty lines, ArrowDown at its end and
 * Shift+Enter leave it; a callout keeps its theme through the adapter; Cmd/Ctrl+Enter checks a to-do.
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { createEditor, Editor, Node, Transforms } from 'slate';
import { withHistory } from 'slate-history';
import { isToggleOpen, setToggleOpen } from '@/editor/plugins/toggle/togglePrefs';
import { blockMapToSlate, slateToBlockMap } from '../adapter';
import { arrowDownAtEnd, blockTypeKey, indentBlocks } from '../commands';
import { isBlockElement, type BlockElement } from '../types';
import { withBlocks } from '../withBlocks';

type Line = [type: string, text: string, depth?: number];
const ELEMENT: Record<string, string> = { Paragraph: 'paragraph', Toggle: 'toggle', Code: 'code', Callout: 'callout', BulletedList: 'bulleted-list' };

function editorOf(lines: Line[]) {
  const doc: Record<string, unknown> = {};
  lines.forEach(([type, text, depth = 0], order) => {
    const id = `b${order}`;
    doc[id] = { id, type, meta: { order, depth }, value: [{ id: `${id}-e`, type: ELEMENT[type], props: { nodeType: 'block' }, children: [{ text }] }] };
  });
  const editor = withBlocks(withHistory(createEditor()));
  editor.children = blockMapToSlate(doc).nodes;
  return editor;
}

const blocks = (editor: Editor): BlockElement[] => editor.children.filter(isBlockElement);
const summary = (editor: Editor) => blocks(editor).map((b) => [b.blockType, Node.string(b), b.depth]);
function caret(editor: Editor, index: number, offset?: number) {
  Transforms.select(editor, offset === undefined ? Editor.end(editor, [index]) : { path: [index, 0, 0], offset });
}

beforeEach(() => localStorage.clear());

describe('the toggle', () => {
  it('is made by + and Space in a paragraph', () => {
    const editor = editorOf([['Paragraph', '+']]);
    caret(editor, 0);
    editor.insertText(' ');
    expect(summary(editor)).toEqual([['Toggle', '', 0]]);
  });

  it('opens on Enter at the end of its line and starts an empty line inside it; Enter on that empty line stays in the body', () => {
    const editor = editorOf([['Toggle', 'Details'], ['Paragraph', 'after']]);
    setToggleOpen('b0', false);
    caret(editor, 0);
    editor.insertBreak();
    expect(summary(editor)).toEqual([['Toggle', 'Details', 0], ['Paragraph', '', 1], ['Paragraph', 'after', 0]]);
    expect(isToggleOpen('b0')).toBe(true);
    expect(editor.selection?.anchor.path[0]).toBe(1);
    editor.insertText('inside');
    editor.insertBreak();
    expect(summary(editor)).toEqual([['Toggle', 'Details', 0], ['Paragraph', 'inside', 1], ['Paragraph', '', 1], ['Paragraph', 'after', 0]]);
  });

  it('becomes a paragraph on Enter when empty, and splits as any line in the middle', () => {
    const editor = editorOf([['Toggle', ''], ['Toggle', 'abcd']]);
    caret(editor, 0);
    editor.insertBreak();
    expect(summary(editor)[0]).toEqual(['Paragraph', '', 0]);
    caret(editor, 1, 2);
    editor.insertBreak();
    expect(summary(editor).slice(1)).toEqual([['Toggle', 'ab', 0], ['Toggle', 'cd', 0]]);
  });

  it('takes blocks into its body with Tab (one level under it, never deeper than the line above) and lets them out with Shift+Tab', () => {
    const editor = editorOf([['Toggle', 'T'], ['Paragraph', 'one'], ['Paragraph', 'two'], ['Paragraph', 'free']]);
    caret(editor, 2);
    expect(indentBlocks(editor, false)).toBe(false);
    caret(editor, 1);
    expect(indentBlocks(editor, false)).toBe(true);
    expect(indentBlocks(editor, false)).toBe(false);
    caret(editor, 2);
    expect(indentBlocks(editor, false)).toBe(true);
    expect(summary(editor).map((line) => line[2])).toEqual([0, 1, 1, 0]);
    expect(indentBlocks(editor, true)).toBe(true);
    expect(indentBlocks(editor, true)).toBe(false);
  });

  it('round-trips as Yoopta writes it', () => {
    const editor = editorOf([['Toggle', 'T'], ['Paragraph', 'in', 1]]);
    const map = slateToBlockMap(editor.children);
    expect(map.b0).toEqual({ id: 'b0', type: 'Toggle', meta: { order: 0, depth: 0 }, value: [{ id: 'b0-e', type: 'toggle', props: { nodeType: 'block' }, children: [{ text: 'T' }] }] });
  });
});

describe('the code block', () => {
  it('Tab indents at the caret, every touched line of a selection, and Shift+Tab takes one indent off each line', () => {
    const editor = editorOf([['Code', 'a\nb']]);
    caret(editor, 0, 0);
    indentBlocks(editor, false);
    expect(Node.string(editor)).toBe('  a\nb');
    Transforms.select(editor, { anchor: { path: [0, 0, 0], offset: 0 }, focus: { path: [0, 0, 0], offset: 6 } });
    indentBlocks(editor, false);
    expect(Node.string(editor)).toBe('    a\n  b');
    indentBlocks(editor, true);
    indentBlocks(editor, true);
    expect(Node.string(editor)).toBe('a\nb');
  });

  it('Enter keeps the line indent, and two empty lines at the end leave the block (they go)', () => {
    const editor = editorOf([['Code', '  x']]);
    caret(editor, 0);
    editor.insertBreak();
    expect(Node.string(blocks(editor)[0] as BlockElement)).toBe('  x\n  ');
    const fresh = editorOf([['Code', 'x\n\n']]);
    caret(fresh, 0);
    fresh.insertBreak();
    expect(summary(fresh)).toEqual([['Code', 'x', 0], ['Paragraph', '', 0]]);
    expect(fresh.selection?.anchor.path[0]).toBe(1);
  });

  it('ArrowDown at its very end and Shift+Enter leave it for the empty line after it', () => {
    const editor = editorOf([['Code', 'x'], ['Paragraph', '']]);
    caret(editor, 0, 0);
    expect(arrowDownAtEnd(editor)).toBe(false);
    caret(editor, 0);
    expect(arrowDownAtEnd(editor)).toBe(true);
    expect(editor.selection?.anchor.path[0]).toBe(1);
    expect(blocks(editor)).toHaveLength(2);
    caret(editor, 0);
    editor.insertSoftBreak();
    expect(editor.selection?.anchor.path[0]).toBe(1);
  });

  it('Backspace at the start makes only an empty one a paragraph', () => {
    const editor = editorOf([['Paragraph', 'p'], ['Code', 'x'], ['Code', '']]);
    caret(editor, 2);
    editor.deleteBackward('character');
    expect(summary(editor)[2]).toEqual(['Paragraph', '', 0]);
    caret(editor, 1, 0);
    editor.deleteBackward('character');
    expect(summary(editor)[0]).toEqual(['Paragraph', 'px', 0]);
  });
});

describe('the callout', () => {
  it('keeps its stored theme', () => {
    const doc = { c: { id: 'c', type: 'Callout', meta: { order: 0, depth: 0 }, value: [{ id: 'e', type: 'callout', props: { nodeType: 'block', theme: 'warning' }, children: [{ text: 'careful' }] }] } };
    const page = blockMapToSlate(doc);
    expect(page.nodes[0]?.value).toBeUndefined();
    expect(slateToBlockMap(page.nodes, page.sidecar, doc)).toEqual(doc);
  });
});

describe('the to-do', () => {
  it('is checked and unchecked by Cmd/Ctrl+Enter at the caret, and other keys pass', () => {
    const doc = { t: { id: 't', type: 'TodoList', meta: { order: 0, depth: 0 }, value: [{ id: 't-e', type: 'todo-list', props: { nodeType: 'block', checked: false }, children: [{ text: 'buy milk' }] }] } };
    const editor = withBlocks(withHistory(createEditor()));
    editor.children = blockMapToSlate(doc).nodes;
    caret(editor, 0, 3);
    const checked = () => (slateToBlockMap(editor.children).t as { value: Array<{ props: { checked: boolean } }> }).value[0]?.props.checked;
    expect(blockTypeKey(editor, new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true }))).toBe(true);
    expect(checked()).toBe(true);
    expect(blockTypeKey(editor, new KeyboardEvent('keydown', { key: 'Enter', metaKey: true }))).toBe(true);
    expect(checked()).toBe(false);
    expect(blockTypeKey(editor, new KeyboardEvent('keydown', { key: 'Enter' }))).toBe(false);
    expect(blockTypeKey(editor, new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(Node.string(editor)).toBe('buy milk');
  });
});
