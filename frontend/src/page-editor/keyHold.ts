/**
 * @file keyHold.ts
 * @description The keys typed while the caret is on its way into the page from outside it (a click on the stage under the
 * text, an edge key pressed on the page body): the editor takes the focus a few milliseconds after the caret is placed (slate-react
 * waits for the operations that placed it to be applied), and the letters typed in that moment went nowhere ("Below." became "elow.";
 * an Enter after Ctrl+End was lost). From the hold until the editor has the focus, printable keys, Enter and Backspace are kept from
 * the page and typed into the editor in order, as editor calls (so a Space still turns `## ` into a heading and Enter splits as a key
 * does), each its own undo step where typing them would make one. The first key or paste after the focus arrived ends the hold: the
 * held keys are typed and drawn at once, so that key finds the text and the caret where they belong (a Shift+Arrow right after the
 * last letter selected from the old caret, and the redraw then took the selection away). Keys of a composition (Android keyboards)
 * are never held: they arrive through `beforeinput` on the editor, which has the focus by then.
 * `refocus` is the same hold for the page's own buttons and fields that hand the caret back (a table's Add row, the link field, the
 * `@` picker, the "+" beside a block): ReactEditor.focus waits while operations are pending, and a key typed in that tick went to the page body.
 * Used by: useStageInput, and the buttons and fields that give the page the focus back.
 */
import { flushSync } from 'react-dom';
import { Editor } from 'slate';
import { HistoryEditor } from 'slate-history';
import { ReactEditor } from 'slate-react';

/** The longest a hold waits for the focus. */
const HOLD_MS = 600;

type Held = { text: string } | { key: 'Enter' | 'ShiftEnter' | 'Backspace' };

interface Hold {
  onKey: (event: KeyboardEvent) => void;
  onPaste: () => void;
  end: () => void;
}

let active: Hold | null = null;

// Listening from the start, so a hold sees a key before the page's own window listeners, which read the caret and act on it.
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (event) => active?.onKey(event), true);
  window.addEventListener('paste', () => active?.onPaste(), true);
}

function heldOf(event: KeyboardEvent): Held | null {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  if (event.key.length === 1) return { text: event.key };
  if (event.key === 'Enter') return { key: event.shiftKey ? 'ShiftEnter' : 'Enter' };
  return event.key === 'Backspace' ? { key: 'Backspace' } : null;
}

function typeOne(editor: Editor, item: Held): void {
  if ('text' in item) editor.insertText(item.text);
  else if (item.key === 'Enter') editor.insertBreak();
  else if (item.key === 'ShiftEnter') editor.insertSoftBreak();
  else editor.deleteBackward('character');
}

/** Holds the typed keys until `editor` has the focus, then types them into it. */
export function holdKeysUntilFocused(editor: Editor & ReactEditor): void {
  active?.end();
  const held: Held[] = [];
  const startedAt = performance.now();
  let frame = 0;
  const end = () => {
    cancelAnimationFrame(frame);
    if (active === hold) active = null;
  };
  /** Ends the hold, with the held keys typed and drawn. */
  const release = () => {
    end();
    if (held.length === 0 || !editor.selection) return;
    let before: Held | null = null;
    for (const item of held) {
      // Typed in one tick, the history would take them as one step: a break, and the text after it, start their own, as when typed.
      const joins = before === null || ('text' in item ? 'text' in before : 'key' in before && before.key === item.key && item.key === 'Backspace');
      if (joins || !HistoryEditor.isHistoryEditor(editor)) typeOne(editor, item);
      else HistoryEditor.withNewBatch(editor, () => typeOne(editor, item));
      before = item;
    }
    // Drawn now rather than in the next tick: the key or paste this makes way for goes to the page's caret, not the editor's.
    flushSync(() => editor.onChange());
  };
  const ready = () => ReactEditor.isFocused(editor) && editor.operations.length === 0 && editor.selection !== null;
  const hold: Hold = {
    onKey: (event) => {
      if (event.isComposing) return;
      if (ready()) return release();
      const typed = heldOf(event);
      if (!typed) return;
      event.preventDefault();
      event.stopPropagation();
      held.push(typed);
    },
    // A paste reaches the editor itself (it has the caret by then): the keys typed before it go in first, in order.
    onPaste: () => {
      if (held.length > 0) release();
    },
    end,
  };
  const check = () => {
    if (ready() || performance.now() - startedAt >= HOLD_MS) return release();
    frame = requestAnimationFrame(check);
  };
  active = hold;
  frame = requestAnimationFrame(check);
}

/** Gives the page the focus back from one of its buttons or fields, typing the keys pressed meanwhile at the caret. */
export function refocus(editor: Editor & ReactEditor): void {
  holdKeysUntilFocused(editor);
  ReactEditor.focus(editor);
}
