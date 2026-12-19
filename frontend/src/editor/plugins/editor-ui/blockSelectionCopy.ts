/**
 * @file blockSelectionCopy.ts
 * @description What a phone's block selection bar (BlockSelectionBar) shares with the editors that hold the selection: the mark on the
 * selection's own UI (the taps that extend the selection ignore touches on it), and writing the copied blocks' HTML and text to the
 * clipboard, falling back to text alone where the rich clipboard is missing.
 * Used by: BlockSelectionBar, page-editor's PhoneBlockSelection.
 */

/** Marks the selection's own UI, so the taps that extend the selection ignore touches on it. */
export const BLOCK_SELECTION_UI = 'data-block-selection-ui';

/** Writes `html` and `text` to the clipboard (text alone where the rich clipboard is missing); false when nothing could be written. */
export async function copyRich(html: string, text: string): Promise<boolean> {
  try {
    if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') throw new Error('Rich clipboard unavailable');
    await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
    return true;
  } catch {
    try {
      await navigator.clipboard?.writeText(text);
      return true;
    } catch {
      return false;
    }
  }
}
