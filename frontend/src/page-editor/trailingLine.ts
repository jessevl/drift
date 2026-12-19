/**
 * @file trailingLine.ts
 * @description The empty last line a click below the text made, or put the caret in, is already the new line: Enter in it adds
 * nothing, so a click under the text,
 * Ctrl+End, Enter and a typed line leave no empty line above it. Typing in the line, or a key with the caret elsewhere, ends that.
 * A phone keyboard's Enter comes as an input Slate turns into a break with no Enter key, and its letters come with no key a page can
 * read, so the break itself asks too (`trailingLineTakesBreak`) and text typed in the line ends the mark (`trailingLineAfterChange`).
 * Used by: useStageInput; withInsertUi (the break and the changes).
 */
import { Node, Range, type Editor, type Operation } from 'slate';
import { isBlockElement, isVoidBlock } from './types';

const marked = new WeakSet<Editor>();

/** A click below the text made or found the empty last line. */
export function markTrailingLine(editor: Editor): void {
  marked.add(editor);
}

/** Whether the caret is in the page's last block and that block is an empty paragraph. */
function inEmptyLastLine(editor: Editor): boolean {
  const { selection } = editor;
  const index = editor.children.length - 1;
  const last = editor.children[index];
  return !!selection && Range.isCollapsed(selection) && selection.anchor.path[0] === index && isBlockElement(last) && last.blockType === 'Paragraph' && !isVoidBlock(last) && Node.string(last) === '';
}

type Key = Pick<KeyboardEvent, 'key' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'defaultPrevented'>;

/** Offered every key in the page (with the editor's selection fresh); true when the key is an Enter the marked line swallows. */
export function trailingLineTakes(editor: Editor, event: Key): boolean {
  if (!marked.has(editor)) return false;
  if (!inEmptyLastLine(editor)) {
    marked.delete(editor);
    return false;
  }
  if (event.key === 'Enter' && !event.shiftKey && !event.defaultPrevented) return true;
  if (!event.ctrlKey && !event.metaKey && (event.key.length === 1 || event.key === 'Backspace' || event.key === 'Delete')) marked.delete(editor);
  return false;
}

/** The line break itself (every Enter ends in one, a phone keyboard's too): true when the marked line swallows it. */
export function trailingLineTakesBreak(editor: Editor): boolean {
  if (!marked.has(editor)) return false;
  if (inEmptyLastLine(editor)) return true;
  marked.delete(editor);
  return false;
}

/** After a change: text typed anywhere ends the mark, so a line written in and emptied again takes Enter as any line does. */
export function trailingLineAfterChange(editor: Editor, operations: readonly Operation[]): void {
  if (marked.has(editor) && operations.some((op) => op.type === 'insert_text')) marked.delete(editor);
}
