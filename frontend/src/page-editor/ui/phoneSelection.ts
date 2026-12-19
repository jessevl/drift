/**
 * @file phoneSelection.ts
 * @description Starting a phone's block selection (Select blocks) on the page: the page is blurred and the browser's
 * selection dropped first (so the keyboard goes down and the selection across the blocks is never drawn as the browser's own), then
 * the block is chosen in the page's block selection. Which editors' selection a phone started is kept, so the desktop's floating AI
 * button does not show over it (the phone's bar has the AI pill).
 * Used by: PhoneBar (Aa → Select blocks), PhoneBlockSelection (the long press, the end), aiBlockRange.
 */
import type { Editor } from 'slate';
import { ReactEditor } from 'slate-react';
import { blockSelectionOf } from './blockSelection';

const phoneSelecting = new WeakSet<Editor>();

/** Whether the editor's block selection is a phone's. */
export function isPhoneSelection(editor: Editor): boolean {
  return phoneSelecting.has(editor) && blockSelectionOf(editor).isOn();
}

/** Starts a phone's block selection with `blockId`: the caret and the keyboard go first, then the block is chosen. */
export function startPhoneSelection(editor: Editor, blockId: string): void {
  try {
    ReactEditor.blur(editor as ReactEditor);
  } catch {
    // Not on the page (a headless editor).
  }
  window.getSelection()?.removeAllRanges();
  phoneSelecting.add(editor);
  blockSelectionOf(editor).select(blockId);
}

/** The phone's selection is over (cleared, or ended by a change). */
export function phoneSelectionEnded(editor: Editor): void {
  phoneSelecting.delete(editor);
}
