/**
 * @file keyHold.test.ts
 * @description Keys typed while the caret is on its way into the page are held, and a paste in that moment types them first;
 * a button or field that hands the focus back (refocus) holds them the same way.
 * @vitest-environment jsdom
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditor, Editor, Node, Transforms } from 'slate';
import { withHistory } from 'slate-history';
import { ReactEditor, withReact } from 'slate-react';
import { paragraphBlock } from './commands';
import { holdKeysUntilFocused, refocus } from './keyHold';

afterEach(() => vi.restoreAllMocks());

describe('holdKeysUntilFocused', () => {
  it('types the held keys before a paste that comes while the focus is on its way', () => {
    vi.spyOn(ReactEditor, 'isFocused').mockReturnValue(false);
    const editor = withReact(createEditor());
    editor.children = [paragraphBlock('')];
    Transforms.select(editor, Editor.start(editor, []));
    holdKeysUntilFocused(editor);
    for (const key of ['T', 'o', 'p']) window.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true }));
    expect(Node.string(editor)).toBe('');
    window.dispatchEvent(new Event('paste'));
    expect(Node.string(editor)).toBe('Top');
    // The hold is over: a later key is the page's again.
    const later = new KeyboardEvent('keydown', { key: 'x', cancelable: true });
    window.dispatchEvent(later);
    expect(later.defaultPrevented).toBe(false);
  });
});

describe('refocus', () => {
  it('asks for the focus and keeps a key typed before it arrives (a table\'s Add column, then "new" at once)', () => {
    const focus = vi.spyOn(ReactEditor, 'focus').mockImplementation(() => undefined);
    vi.spyOn(ReactEditor, 'isFocused').mockReturnValue(false);
    const editor = withReact(createEditor());
    editor.children = [paragraphBlock('')];
    Transforms.select(editor, Editor.start(editor, []));
    refocus(editor);
    expect(focus).toHaveBeenCalledWith(editor);
    const typed = new KeyboardEvent('keydown', { key: 'n', cancelable: true });
    window.dispatchEvent(typed);
    expect(typed.defaultPrevented).toBe(true);
    window.dispatchEvent(new Event('paste'));
    expect(Node.string(editor)).toBe('n');
  });
});

describe('the first key after the focus arrived', () => {
  it('finds the held keys typed, with a break and the text after it as undo steps of their own', async () => {
    const focused = vi.spyOn(ReactEditor, 'isFocused').mockReturnValue(false);
    const editor = withReact(withHistory(createEditor()));
    editor.children = [paragraphBlock('')];
    Transforms.select(editor, Editor.start(editor, []));
    await Promise.resolve();
    holdKeysUntilFocused(editor);
    for (const key of ['o', 'n', 'e', 'Enter', 't', 'w', 'o']) window.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true }));
    expect(Node.string(editor)).toBe('');
    focused.mockReturnValue(true);
    // A key the hold never keeps: it goes to the page, which has the text by then.
    const arrow = new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, cancelable: true });
    window.dispatchEvent(arrow);
    expect(arrow.defaultPrevented).toBe(false);
    const text = () => editor.children.map((block) => Node.string(block)).join('|');
    expect(text()).toContain('one');
    expect(text()).toContain('two');
    editor.undo();
    expect(text()).not.toContain('two');
    expect(text()).toContain('one');
  });
});
