/**
 * @file copy.ts
 * @description What a copy, a cut or a drag out of the page puts on the clipboard: a selection inside one text block is Slate's own fragment of that block's element (`application/x-slate-fragment`, with its HTML and text); a selection across blocks, or a selected picture or divider, is
 * Drift's block clipboard (driftClipboard: Yoopta's HTML with the blocks as JSON, and the blocks' text a blank line apart). The
 * blocks at the ends are cut to the selection, and an end cut down to nothing is left out. Selected blocks (the block selection)
 * go whole: Drift's block clipboard, and Slate's fragment of the blocks themselves, ids and all, so a cut pasted back over a
 * block selection is the same blocks again.
 * Used by: withText.
 */
import { Editor, Node, Range, Transforms } from 'slate';
import { ReactEditor } from 'slate-react';
import { slateToBlockMap, isStoredBlock } from '../../adapter';
import { isBlockElement, isVoidBlock } from '../../types';
import { blockSelectionOf } from '../../ui/blockSelection';
import { inlineHtml, writeBlocks } from './driftClipboard';
import type { StoredBlockData } from './htmlToBlocks';

export const SLATE_FRAGMENT = 'application/x-slate-fragment';

/** Slate's encoding of a fragment on the clipboard (slate-dom's setFragmentData). */
export function encodeFragment(fragment: unknown): string {
  return window.btoa(encodeURIComponent(JSON.stringify(fragment)));
}

/** The stored blocks a range covers, the blocks at its ends cut to it. */
export function blocksInRange(editor: Editor, range: Range): StoredBlockData[] {
  const fragment = Editor.fragment(editor, range).filter(isBlockElement);
  const last = fragment.length - 1;
  // An end cut down to nothing (the selection starts at the end of a line) is not copied as an empty line.
  const kept = fragment.filter((block, index) => !((index === 0 || index === last) && last > 0 && !isVoidBlock(block) && Node.string(block) === ''));
  return Object.values(slateToBlockMap(kept)).filter(isStoredBlock) as StoredBlockData[];
}

/**
 * Takes the browser's selection into the editor before a copy or cut: Slate reads it on `selectionchange` with a delay, so keys
 * pressed quickly (Shift+arrows, then Ctrl+C) would copy the selection of a moment ago.
 */
export function syncSelection(editor: ReactEditor): void {
  const dom = window.getSelection();
  if (!dom || dom.rangeCount === 0 || !dom.anchorNode || !ReactEditor.hasDOMNode(editor, dom.anchorNode)) return;
  const range = ReactEditor.toSlateRange(editor, dom, { exactMatch: false, suppressThrow: true });
  if (range && !(editor.selection && Range.equals(range, editor.selection))) Transforms.select(editor, range);
}

/**
 * The browser's selection read into the editor quietly, with no operation and so no redraw: for the keys whose handlers read the
 * selection (Enter, Backspace, Delete, Tab, the arrows; slate-react moves Left and Right itself). A redraw scheduled here could land
 * after the browser carried out a key it handles itself (Shift+Left) and write the older selection back, losing that step.
 */
export function readDomSelection(editor: ReactEditor): void {
  const dom = window.getSelection();
  if (!dom || dom.rangeCount === 0 || !dom.anchorNode || !ReactEditor.hasDOMNode(editor, dom.anchorNode)) return;
  const range = ReactEditor.toSlateRange(editor, dom, { exactMatch: false, suppressThrow: true });
  // Slate interop: the selection set without an operation; slate-react's own selectionchange brings it in as one right after.
  if (range && !(editor.selection && Range.equals(range, editor.selection))) editor.selection = range;
}

/** Writes the selection to `data`. False when there is nothing to copy (a caret that is not on a picture or divider). */
export function writeSelection(editor: Editor, data: Pick<DataTransfer, 'setData'>): boolean {
  const run = blockSelectionOf(editor).run();
  if (run) {
    const whole = Editor.range(editor, [run.from], [run.to]);
    const { html, text } = writeBlocks(blocksInRange(editor, whole));
    data.setData(SLATE_FRAGMENT, encodeFragment(editor.children.slice(run.from, run.to + 1)));
    data.setData('text/html', html);
    data.setData('text/plain', text);
    return true;
  }
  const { selection } = editor;
  if (!selection) return false;
  const [start, end] = Range.edges(selection);
  const first = start.path[0];
  const onVoid = first !== undefined && isVoidBlock(editor.children[first]);
  if (Range.isCollapsed(selection) && !onVoid) return false;
  if (first === end.path[0] && !onVoid) {
    const element = Node.fragment(editor, selection)[0];
    const content = isBlockElement(element) ? element.children : [];
    const encoded = encodeFragment(content);
    data.setData(SLATE_FRAGMENT, encoded);
    const inner = content.map((node) => inlineHtml((node as { children?: unknown[] }).children)).join('');
    data.setData('text/html', `<span data-slate-fragment="${encoded}">${inner}</span>`);
    data.setData('text/plain', Editor.string(editor, selection));
    return true;
  }
  const range = onVoid && Range.isCollapsed(selection) ? Editor.range(editor, [first]) : selection;
  const { html, text } = writeBlocks(blocksInRange(editor, range));
  data.setData('text/html', html);
  data.setData('text/plain', text);
  return true;
}
