/**
 * @file withInsertUi.ts
 * @description Joins the page's insert and move chrome to the editor itself: after every change the slash menu (slashController)
 * and the block selection (blockSelection) look at the document and the selection, and the chrome that shows the state at the
 * caret (the phone bar) is told; Enter while the slash menu is open (or with a "/query" typed in the same breath) inserts its highlighted entry. Enter is taken here rather than
 * from a key event because a phone keyboard sends it as an input (`insertParagraph`) that Slate turns into `insertBreak`.
 * The empty last line a click below the text made swallows the break (trailingLine).
 * Used by: createBlockEditor; PhoneBar (watchEditor).
 */
import type { Editor } from 'slate';
import { blockSelectionOf } from './blockSelection';
import { slashOf } from './slashController';
import { trailingLineAfterChange, trailingLineTakesBreak } from '../trailingLine';

const watchers = new WeakMap<Editor, Set<() => void>>();

/** Calls `onChange` after every change of the editor (its document or its selection); returns the stop. */
export function watchEditor(editor: Editor, onChange: () => void): () => void {
  const set = watchers.get(editor) ?? new Set();
  watchers.set(editor, set);
  set.add(onChange);
  return () => void set.delete(onChange);
}

export function withInsertUi<T extends Editor>(editor: T): T {
  const { onChange, insertBreak } = editor;
  editor.onChange = (options) => {
    slashOf(editor).afterChange(editor.operations);
    blockSelectionOf(editor).afterChange();
    trailingLineAfterChange(editor, editor.operations);
    onChange(options);
    watchers.get(editor)?.forEach((watcher) => watcher());
  };
  editor.insertBreak = () => {
    // The menu first catches up with the document: text a phone keyboard held back ("/h1") is applied together with its Enter,
    // before the change that would open the menu has been announced, and "/h1" with Enter must still make a heading.
    const slash = slashOf(editor);
    slash.afterChange(editor.operations);
    if (slash.choose()) return;
    // The empty last line a click below the text made takes no Enter, a phone keyboard's included (trailingLine).
    if (trailingLineTakesBreak(editor)) return;
    insertBreak();
  };
  return editor;
}
