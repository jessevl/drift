/**
 * @file softEnter.ts
 * @description An Enter that a phone's on-screen keyboard sends only as an input, with no Enter key going down: a `beforeinput` of
 * type `insertParagraph` (Shift+Enter: `insertLineBreak`) that no Enter keydown came just before. Slate would split the line at once,
 * past everything on the page that reads the Enter key while it is open (the `@` and `#` pickers, a table's new row, selected blocks),
 * so it is turned into an Enter key on the editable; when nothing takes that key,
 * the editor breaks the line itself. The slash menu reads Enter from the break as well (withInsertUi), so it works either way.
 * Android's keyboards send `beforeinput` that cannot be cancelled: Slate's Android input manager applies those in order, and they are
 * left to it. Off in a read-only page.
 * Used by: PageSurface.
 */
import { Editor, Transforms } from 'slate';
import { ReactEditor } from 'slate-react';

/** A real Enter keydown this recent means the break that follows it is that key's, which the usual path already handled. */
const KEY_ENTER_WINDOW_MS = 300;

/** The input types that are a press of Enter (Shift+Enter for a line break). */
function enterOfInput(inputType: string): { shiftKey: boolean } | null {
  if (inputType === 'insertParagraph') return { shiftKey: false };
  if (inputType === 'insertLineBreak') return { shiftKey: true };
  return null;
}

/** Listens on the page's area for a soft keyboard's Enter (see the file header). Returns the cleanup. */
export function listenForSoftEnter(area: HTMLElement, editor: Editor & ReactEditor): () => void {
  let lastKeyEnterAt = -Infinity;

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter') lastKeyEnterAt = performance.now();
  };

  const onBeforeInput = (event: InputEvent) => {
    const enter = enterOfInput(event.inputType);
    if (!enter || !event.cancelable || ReactEditor.isReadOnly(editor) || !ReactEditor.hasEditableTarget(editor, event.target)) return;
    if (performance.now() - lastKeyEnterAt < KEY_ENTER_WINDOW_MS) return;
    // Slate's own break (its listener is on the editable, under this one) must not run as well.
    event.preventDefault();
    event.stopImmediatePropagation();
    // The break goes where the keyboard says, as Slate would put it.
    const [target] = event.getTargetRanges?.() ?? [];
    const range = target ? ReactEditor.toSlateRange(editor, target, { exactMatch: false, suppressThrow: true }) : null;
    if (range) Transforms.select(editor, range);
    const key = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', shiftKey: enter.shiftKey, bubbles: true, cancelable: true });
    ReactEditor.toDOMNode(editor, editor).dispatchEvent(key);
    if (key.defaultPrevented) return;
    if (enter.shiftKey) Editor.insertSoftBreak(editor);
    else Editor.insertBreak(editor);
  };

  window.addEventListener('keydown', onKeyDown, true);
  area.addEventListener('beforeinput', onBeforeInput, true);
  return () => {
    window.removeEventListener('keydown', onKeyDown, true);
    area.removeEventListener('beforeinput', onBeforeInput, true);
  };
}
