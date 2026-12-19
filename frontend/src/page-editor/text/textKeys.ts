/**
 * @file textKeys.ts
 * @description Keys inside the page's text that the browser alone does not handle (Cmd/Ctrl+A in two steps is the
 * block selection's: ui/blockKeys): Ctrl+Shift+Home / End (Cmd+Shift+Up / Down) select to the page's start or end; Ctrl+Home / Ctrl+End (Cmd+Up / Cmd+Down on a
 * Mac) to the start of the first and the end of the last text block with the page scrolled to its true top or end (a page that ends
 * in a picture or a table gets an empty last line, so what is typed next lands at the end), and the caret
 * source the typed pickers read. Word and line deletion (Alt/Ctrl+Backspace, Cmd+Backspace) and Home/End are the browser's and
 * Slate's own: they run through `deleteBackward` with a unit and keep the block rules.
 * Used by: useTextChrome.
 */
import { Editor, Transforms } from 'slate';
import { ReactEditor } from 'slate-react';
import type { CaretSource } from '@/editor/caretSource';
import { textDef } from '../blocks';
import { syncSelection } from './clipboard/copy';
import { currentBlock, paragraphBlock } from '../commands';
import { isBlockElement, isVoidBlock } from '../types';

/** Where the caret is for the typed pickers: the one editor and the text block the caret is in. */
export function slateCaretSource(editor: Editor): CaretSource {
  return () => {
    const entry = currentBlock(editor);
    if (!entry || isVoidBlock(entry[0])) return null;
    return { slate: editor, blockId: entry[0].blockId, blockType: entry[0].blockType, blockPath: entry[1] };
  };
}

/** Which edge of the page a key selects to: Ctrl+Shift+End / Ctrl+Shift+Home, or Cmd+Shift+Down / Cmd+Shift+Up on a Mac. */
export function selectEdgeKey(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>): 'start' | 'end' | null {
  if (!event.shiftKey || event.altKey) return null;
  if ((event.ctrlKey && event.key === 'End') || (event.metaKey && event.key === 'ArrowDown')) return 'end';
  return (event.ctrlKey && event.key === 'Home') || (event.metaKey && event.key === 'ArrowUp') ? 'start' : null;
}

/** The scroll box of the page, put at its true top or end (past the space under the last block) in the next frame. */
function scrollToEdge(editor: Editor & ReactEditor, edge: 'start' | 'end'): void {
  const scroller = ReactEditor.toDOMNode(editor, editor).closest<HTMLElement>('[data-page-scroll]');
  if (scroller) requestAnimationFrame(() => (scroller.scrollTop = edge === 'end' ? scroller.scrollHeight : 0));
}

/**
 * Ctrl+Shift+End / Home: from where the selection started to the very end or start of the page, pictures, tables and dividers
 * included; one editor, so the whole page is always there to select.
 */
export function selectToEdge(editor: Editor & ReactEditor, edge: 'start' | 'end'): boolean {
  // From where the browser's caret is now: the editor's copy of it may lag a click or an arrow just before.
  syncSelection(editor);
  const { selection } = editor;
  if (!selection || editor.children.length === 0) return false;
  Transforms.select(editor, { anchor: selection.anchor, focus: edge === 'end' ? Editor.end(editor, []) : Editor.start(editor, []) });
  scrollToEdge(editor, edge);
  return true;
}

/** Ctrl+Home / Ctrl+End: the caret to the start of the first, or the end of the last, text block; the page scrolled to its edge. */
export function jumpToEdge(editor: Editor & ReactEditor, edge: 'start' | 'end'): boolean {
  const blocks = editor.children.filter(isBlockElement);
  if (blocks.length === 0) return false;
  const last = editor.children.length - 1;
  // A text block, not a void (a picture) or a nested block (a table, whose cells hold text but are not a line to write on).
  const isLine = (i: number) => {
    const node = editor.children[i];
    return isBlockElement(node) && !isVoidBlock(node) && textDef(node.blockType) !== undefined;
  };
  if (edge === 'end' && !isLine(last)) Transforms.insertNodes(editor, paragraphBlock(), { at: [last + 1] });
  const indexes = editor.children.map((_node, index) => index);
  const order = edge === 'start' ? indexes : indexes.reverse();
  const index = order.find(isLine);
  if (index === undefined) return false;
  Transforms.select(editor, edge === 'start' ? Editor.start(editor, [index]) : Editor.end(editor, [index]));
  ReactEditor.focus(editor);
  scrollToEdge(editor, edge);
  return true;
}
