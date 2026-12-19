/**
 * @file lineHint.test.ts
 * @description Which line shows the empty line's hint: the caret's empty text line while the page has the focus (not a line with
 * text, not a picture, not with a selection), and the only line of an empty page even without the focus.
 */
import { describe, expect, it } from 'vitest';
import { Editor, Transforms } from 'slate';
import { createBlockEditor } from '../createBlockEditor';
import { newBlock, paragraphBlock } from '../commands';
import { hintLine } from './lineHint';

function page(...blocks: ReturnType<typeof paragraphBlock>[]) {
  const editor = createBlockEditor();
  editor.children = blocks;
  return editor;
}

describe('the empty line hint', () => {
  it('is on the caret empty line while focused, and nowhere without the focus on a page with text', () => {
    const editor = page(paragraphBlock('text'), paragraphBlock(''), newBlock('HeadingTwo'));
    Transforms.select(editor, Editor.start(editor, [1]));
    expect(hintLine(editor, true)).toEqual([1]);
    expect(hintLine(editor, false)).toBeNull();
    Transforms.select(editor, Editor.start(editor, [2]));
    expect(hintLine(editor, true)).toEqual([2]);
    Transforms.select(editor, Editor.end(editor, [0]));
    expect(hintLine(editor, true)).toBeNull();
    Transforms.select(editor, { anchor: Editor.start(editor, [1]), focus: Editor.end(editor, [0]) });
    expect(hintLine(editor, true)).toBeNull();
  });

  it('is never on a picture or a divider', () => {
    const editor = page(paragraphBlock('a'), newBlock('Divider'));
    Transforms.select(editor, Editor.start(editor, [1]));
    expect(hintLine(editor, true)).toBeNull();
  });

  it('is on the only line of an empty page, focused or not', () => {
    const editor = page(paragraphBlock(''));
    expect(hintLine(editor, false)).toEqual([0]);
    Transforms.select(editor, Editor.start(editor, [0]));
    expect(hintLine(editor, true)).toEqual([0]);
  });
});
