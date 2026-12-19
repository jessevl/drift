/**
 * @file trailingLine.test.ts
 * @description The empty last line a click below the text marked takes no Enter, until it is typed in or the caret leaves it.
 */
import { describe, expect, it } from 'vitest';
import { createEditor, Editor, Transforms } from 'slate';
import { paragraphBlock } from './commands';
import { markTrailingLine, trailingLineAfterChange, trailingLineTakes, trailingLineTakesBreak } from './trailingLine';

const key = (k: string, mods: Partial<{ shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }> = {}) => ({ key: k, shiftKey: false, ctrlKey: false, metaKey: false, defaultPrevented: false, ...mods });

function pageEndingEmpty() {
  const editor = createEditor();
  editor.children = [paragraphBlock('Text'), paragraphBlock('')];
  Transforms.select(editor, Editor.start(editor, [1]));
  return editor;
}

describe('trailing line', () => {
  it('takes Enter in the marked empty last line, and not before the mark', () => {
    const editor = pageEndingEmpty();
    expect(trailingLineTakes(editor, key('Enter'))).toBe(false);
    markTrailingLine(editor);
    expect(trailingLineTakes(editor, key('Enter'))).toBe(true);
    expect(trailingLineTakes(editor, key('Enter', { shiftKey: true }))).toBe(false);
    expect(trailingLineTakes(editor, key('Enter'))).toBe(true);
  });

  it('lets Enter work once a letter was typed there, or once the caret was elsewhere', () => {
    const typed = pageEndingEmpty();
    markTrailingLine(typed);
    expect(trailingLineTakes(typed, key('a'))).toBe(false);
    expect(trailingLineTakes(typed, key('Enter'))).toBe(false);
    const moved = pageEndingEmpty();
    markTrailingLine(moved);
    Transforms.select(moved, Editor.end(moved, [0]));
    expect(trailingLineTakes(moved, key('Enter'))).toBe(false);
    Transforms.select(moved, Editor.start(moved, [1]));
    expect(trailingLineTakes(moved, key('Enter'))).toBe(false);
  });

  it('swallows the break itself, as a phone keyboard\'s Enter reaches it, until text is typed in the line', () => {
    const editor = pageEndingEmpty();
    expect(trailingLineTakesBreak(editor)).toBe(false);
    markTrailingLine(editor);
    expect(trailingLineTakesBreak(editor)).toBe(true);
    trailingLineAfterChange(editor, [{ type: 'insert_text', path: [1, 0, 0], offset: 0, text: 'a' }]);
    expect(trailingLineTakesBreak(editor)).toBe(false);
  });
});
