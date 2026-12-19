/**
 * @file tableEditing.test.ts
 * @description Editing a table in page-editor on the real editor stack: Tab and Shift+Tab across cells (the last cell adds a row),
 * Enter down a column (the last row adds one), Shift+Enter a line break in the cell, the arrows and row shortcuts, Backspace and
 * Delete at a cell's edges and next to a table (never merging into it), deleting a range of cells or one reaching out of a table,
 * and pasting tab-separated text (the table grows to fit, one undo step).
 */
import { describe, expect, it } from 'vitest';
import { Editor, Node, Transforms } from 'slate';
import { HistoryEditor } from 'slate-history';
import { blockTypeKey, indentBlocks } from '../../commands';
import { isBlockElement } from '../../types';
import { caretCell, caretInCell, cellTexts, editorOf, pageWithTable } from './testTable';

const key = (init: Partial<KeyboardEvent>) => ({ key: '', metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, isComposing: false, ...init }) as KeyboardEvent;
const blockIds = (editor: Editor) => editor.children.filter(isBlockElement).map((b) => b.blockId);
const clipboard = (text: string) => ({ getData: (type: string) => (type === 'text/plain' ? text : ''), types: ['text/plain'] }) as unknown as DataTransfer;

describe('table keys', () => {
  it('Tab moves to the next cell and on to the next row; at the very last cell it adds a row', () => {
    const editor = editorOf(pageWithTable([['a', 'b'], ['c', 'd']]));
    caretInCell(editor, 0, 0);
    expect(indentBlocks(editor, false)).toBe(true);
    expect(caretCell(editor)).toEqual([0, 1]);
    indentBlocks(editor, false);
    expect(caretCell(editor)).toEqual([1, 0]);
    caretInCell(editor, 1, 1);
    indentBlocks(editor, false);
    expect(cellTexts(editor)).toEqual([['a', 'b'], ['c', 'd'], ['', '']]);
    expect(caretCell(editor)).toEqual([2, 0]);
  });

  it('Shift+Tab moves back a cell and stays in the first', () => {
    const editor = editorOf(pageWithTable([['a', 'b'], ['c', 'd']]));
    caretInCell(editor, 1, 0);
    indentBlocks(editor, true);
    expect(caretCell(editor)).toEqual([0, 1]);
    caretInCell(editor, 0, 0);
    expect(indentBlocks(editor, true)).toBe(true);
    expect(caretCell(editor)).toEqual([0, 0]);
  });

  it('Enter moves down the column and adds a row at the end; Shift+Enter breaks the line in the cell', () => {
    const editor = editorOf(pageWithTable([['a', 'b'], ['c', 'd']]));
    caretInCell(editor, 0, 1);
    editor.insertBreak();
    expect(caretCell(editor)).toEqual([1, 1]);
    editor.insertBreak();
    expect(cellTexts(editor)).toHaveLength(3);
    expect(caretCell(editor)).toEqual([2, 1]);
    editor.insertText('x');
    editor.insertSoftBreak();
    editor.insertText('y');
    expect(cellTexts(editor)[2]).toEqual(['', 'x\ny']);
  });

  it('the arrows Up and Down move within the column and stay at the edges; Cmd+Enter adds a row below', () => {
    const editor = editorOf(pageWithTable([['a', 'b'], ['c', 'd']]));
    caretInCell(editor, 0, 1);
    expect(blockTypeKey(editor, key({ key: 'ArrowDown' }))).toBe(true);
    expect(caretCell(editor)).toEqual([1, 1]);
    expect(blockTypeKey(editor, key({ key: 'ArrowDown' }))).toBe(true);
    expect(caretCell(editor)).toEqual([1, 1]);
    blockTypeKey(editor, key({ key: 'ArrowUp' }));
    expect(caretCell(editor)).toEqual([0, 1]);
    expect(blockTypeKey(editor, key({ key: 'Enter', ctrlKey: true }))).toBe(true);
    expect(cellTexts(editor)).toEqual([['a', 'b'], ['', ''], ['c', 'd']]);
  });

  it('leaves a key that is composing to the keyboard', () => {
    const editor = editorOf(pageWithTable([['a'], ['b']]));
    caretInCell(editor, 0, 0);
    expect(blockTypeKey(editor, key({ key: 'ArrowDown', isComposing: true }))).toBe(false);
  });
});

describe('Backspace and Delete in and around a table', () => {
  it('does nothing at a cell start or end', () => {
    const editor = editorOf(pageWithTable([['a', 'b']]));
    caretInCell(editor, 0, 1, 0);
    editor.deleteBackward('character');
    caretInCell(editor, 0, 0);
    editor.deleteForward('character');
    expect(cellTexts(editor)).toEqual([['a', 'b']]);
    editor.deleteBackward('character');
    expect(cellTexts(editor)).toEqual([['', 'b']]);
  });

  it('never merges a line into a table: an empty line under it goes, a line with text keeps its text', () => {
    const editor = editorOf(pageWithTable([['a', 'b']], 'above', ''));
    Transforms.select(editor, Editor.start(editor, [2]));
    editor.deleteBackward('character');
    expect(blockIds(editor)).toEqual(['a', 't']);
    expect(caretCell(editor)).toEqual([0, 1]);

    const kept = editorOf(pageWithTable([['a', 'b']]));
    Transforms.select(kept, Editor.start(kept, [2]));
    kept.deleteBackward('character');
    expect(blockIds(kept)).toEqual(['a', 't', 'b']);
    expect(Node.string(kept.children[2] as Node)).toBe('below');
    expect(caretCell(kept)).toEqual([0, 1]);

    Transforms.select(kept, Editor.end(kept, [0]));
    kept.deleteForward('character');
    expect(blockIds(kept)).toEqual(['a', 't', 'b']);
    expect(caretCell(kept)).toEqual([0, 0]);
  });

  it('clears a range of cells and keeps the table; a range from a paragraph into the table takes the table whole', () => {
    const editor = editorOf(pageWithTable([['a', 'b'], ['c', 'd'], ['e', 'f']]));
    Transforms.select(editor, { anchor: { path: [1, 0, 0, 0, 0], offset: 0 }, focus: { path: [1, 0, 1, 1, 0], offset: 1 } });
    editor.deleteFragment();
    expect(cellTexts(editor)).toEqual([['', ''], ['', ''], ['e', 'f']]);

    const across = editorOf(pageWithTable([['a', 'b']]));
    Transforms.select(across, { anchor: { path: [0, 0, 0], offset: 2 }, focus: { path: [1, 0, 0, 1, 0], offset: 1 } });
    across.deleteFragment();
    expect(blockIds(across)).toEqual(['a', 'b']);
    expect(Node.string(across.children[0] as Node)).toBe('ab');
  });
});

describe('pasting into a table', () => {
  it('pastes 31 tab-separated rows, growing the table, as one undo step', () => {
    const editor = editorOf(pageWithTable([['', ''], ['', '']]));
    const rows = Array.from({ length: 31 }, (_, i) => `name ${i}\t${i}`);
    caretInCell(editor, 0, 0);
    editor.insertData(clipboard(rows.join('\n')));
    const texts = cellTexts(editor);
    expect(texts).toHaveLength(31);
    expect(texts[30]).toEqual(['name 30', '30']);
    expect(caretCell(editor)).toEqual([30, 1]);
    if (HistoryEditor.isHistoryEditor(editor)) editor.undo();
    expect(cellTexts(editor)).toEqual([['', ''], ['', '']]);
  });

  it('pastes plain lines into the cell, keeping their breaks there', () => {
    const editor = editorOf(pageWithTable([['a', 'b']]));
    caretInCell(editor, 0, 0);
    editor.insertData(clipboard('one\ntwo'));
    expect(cellTexts(editor)).toEqual([['aone\ntwo', 'b']]);
  });
});
