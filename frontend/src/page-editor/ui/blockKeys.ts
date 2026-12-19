/**
 * @file blockKeys.ts
 * @description The page's keys and clipboard for whole blocks, on the desktop and the phone alike where they apply:
 * - Ctrl+Shift+Up and Down move the block at the caret (the blocks a selection touches, or the selected blocks) one place, one
 *   Undo step each, the caret or the selection going along. With Cmd (a Mac)
 *   they select to the page's start or end instead.
 * - Escape selects the blocks at the caret as whole blocks (when nothing else claimed the key); Cmd/Ctrl+A selects the block's text
 *   first and every block the second time.
 * - With blocks selected: Backspace, Delete and Enter remove them, a typed letter or a paste replaces them (with a paragraph that
 *   holds it), Cut takes them, Up and Down select the block above or below, Shift+Up and Down grow or shrink the run, Escape ends
 *   it, and the Menu key (Shift+F10) opens the block menu. Copy, Tab and the AI menu's key act on the selection as they are, since
 *   the editor's selection spans the blocks.
 * Keys are read on the window in the capture phase (ahead of Slate), only when the event comes from this page's editable.
 * Used by: PageChrome.
 */
import { Editor, Node, Range, Transforms } from 'slate';
import { ReactEditor } from 'slate-react';
import { selectedBlocks } from '../commands';
import { isBlockElement, type BlockElement } from '../types';
import { asOneStep, moveRunBy, removeRun, type BlockRun } from './blockOps';
import { blockSelectionOf } from './blockSelection';

export const isMod = (event: KeyboardEvent) => (event.metaKey || event.ctrlKey) && !event.altKey;

/** The page's editable element, or null when the editor is not on the page. */
export function pageOf(editor: Editor): HTMLElement | null {
  try {
    return ReactEditor.toDOMNode(editor as ReactEditor, editor);
  } catch {
    return null;
  }
}

/** The run the move keys and the block menu act on: the selected blocks, else the blocks the editor's selection touches. */
export function actingRun(editor: Editor): BlockRun | null {
  const selected = blockSelectionOf(editor).run();
  if (selected) return selected;
  const touched = selectedBlocks(editor);
  const first = touched[0]?.[1][0];
  const last = touched[touched.length - 1]?.[1][0];
  return first === undefined || last === undefined ? null : { from: first, to: last };
}

/** Moves the acting run one place; a block selection is kept on the moved blocks. */
export function moveActing(editor: Editor, direction: -1 | 1): boolean {
  const run = actingRun(editor);
  if (!run) return false;
  const store = blockSelectionOf(editor);
  const ends = store.ends();
  if (!moveRunBy(editor, run, direction)) return false;
  if (ends) store.select(ends.anchor, ends.focus);
  return true;
}

/** Floating things that own Escape while open (a picker, a menu, the slash menu, the link card). */
const ESCAPE_OWNERS = '[data-floating-panel], [data-testid="slash-frame"], [data-testid="inline-tag-picker"], [data-testid="link-card"], [role="menu"], [role="listbox"]';

/** Selects the blocks the editor's selection touches as whole blocks. */
export function selectTouched(editor: Editor): boolean {
  const touched = selectedBlocks(editor);
  const first = touched[0]?.[0];
  const last = touched[touched.length - 1]?.[0];
  if (!first || !last) return false;
  blockSelectionOf(editor).select(first.blockId, last.blockId);
  return true;
}

/** Cmd/Ctrl+A: the caret block's text first, then every block. */
function selectAll(editor: Editor): boolean {
  const store = blockSelectionOf(editor);
  const { selection } = editor;
  const index = selection?.anchor.path[0];
  if (store.run() || !selection || index === undefined) return selectAllBlocks(editor);
  const whole = Editor.range(editor, [index]);
  const [start, end] = Range.edges(selection);
  const blockDone = Node.string(Node.get(editor, [index])) === '' || (start.path[0] === index && end.path[0] === index && Editor.isStart(editor, start, [index]) && Editor.isEnd(editor, end, [index]));
  if (blockDone || start.path[0] !== end.path[0]) return selectAllBlocks(editor);
  Transforms.select(editor, whole);
  return true;
}

function selectAllBlocks(editor: Editor): boolean {
  if (editor.children.length === 0) return false;
  blockSelectionOf(editor).selectRun({ from: 0, to: editor.children.length - 1 });
  return true;
}

/** Up and Down with blocks selected: one block above or below (Shift: the run's focus end moves). */
function stepSelection(editor: Editor, run: BlockRun, down: boolean, grow: boolean): void {
  const store = blockSelectionOf(editor);
  const ends = store.ends();
  if (!ends) return;
  if (grow) {
    const focusAt = editor.children.findIndex((node) => (node as { blockId?: string }).blockId === ends.focus);
    const next = editor.children[focusAt + (down ? 1 : -1)] as { blockId?: string } | undefined;
    if (next?.blockId) store.select(ends.anchor, next.blockId);
    return;
  }
  const at = down ? Math.min(editor.children.length - 1, run.to + 1) : Math.max(0, run.from - 1);
  store.selectRun({ from: at, to: at });
}

/** Cmd/Ctrl+Shift+Up and Down: the move keys (desktop and a phone's hardware keyboard). True when taken. */
export function moveKey(editor: Editor, event: KeyboardEvent): boolean {
  if (event.isComposing || !isMod(event) || !event.shiftKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return false;
  // Cmd+Shift+Up / Down select to the page's start or end (text/textKeys `selectToEdge`); Ctrl moves.
  if (event.metaKey) return false;
  moveActing(editor, event.key === 'ArrowUp' ? -1 : 1);
  // Taken even at the page's edge, where the browser would otherwise select to the start or end.
  return true;
}

/**
 * The desktop's block selection keys (PageChrome calls it in the capture phase for events from the editable; true when taken).
 * `openMenu` opens the block menu for the selected blocks.
 */
export function blockKey(editor: Editor, event: KeyboardEvent, openMenu: () => void): boolean {
  if (event.isComposing) return false;
  if (isMod(event) && !event.shiftKey && event.key.toLowerCase() === 'a') return selectAll(editor);
  const store = blockSelectionOf(editor);
  const run = store.run();
  if (!run) return false;
  if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
    openMenu();
    return true;
  }
  if (event.key === 'Escape') {
    store.clear(true);
    return true;
  }
  if (!isMod(event) && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
    stepSelection(editor, run, event.key === 'ArrowDown', event.shiftKey);
    return true;
  }
  if (!isMod(event) && (event.key === 'Backspace' || event.key === 'Delete' || event.key === 'Enter')) {
    removeRun(editor, run);
    return true;
  }
  if (!isMod(event) && !event.altKey && event.key.length === 1) {
    removeRun(editor, run, true);
    Transforms.insertText(editor, event.key);
    return true;
  }
  return false;
}

/** Escape at the caret, once nothing else (a picker, a menu) took it: the blocks there become selected. Called in the bubble phase. */
export function escapeKey(editor: Editor, event: KeyboardEvent): boolean {
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || blockSelectionOf(editor).run()) return false;
  if (document.querySelector(ESCAPE_OWNERS)) return false;
  return selectTouched(editor);
}

/** The whole blocks of a Slate fragment on the clipboard (a copy from a page), or null. */
function copiedBlocks(data: DataTransfer): BlockElement[] | null {
  const encoded = data.getData('application/x-slate-fragment');
  if (!encoded) return null;
  try {
    const parsed: unknown = JSON.parse(decodeURIComponent(window.atob(encoded)));
    const blocks = Array.isArray(parsed) ? parsed.filter(isBlockElement) : [];
    return blocks.length > 0 ? blocks : null;
  } catch {
    return null;
  }
}

/** Cut and paste over selected blocks (copy is the editor's own: its selection spans them). True when taken. */
export function blockClipboard(editor: Editor, event: ClipboardEvent): boolean {
  const run = blockSelectionOf(editor).run();
  if (!run || !event.clipboardData) return false;
  if (event.type === 'cut') {
    // Slate interop: the editor's own fragment writer (and any text helper that extends it) fills the clipboard.
    ReactEditor.setFragmentData(editor as ReactEditor, event.clipboardData, 'cut');
    removeRun(editor, run);
    return true;
  }
  if (event.type === 'paste') {
    const blocks = copiedBlocks(event.clipboardData);
    if (blocks) {
      // Blocks copied from a page take the selected blocks' place whole (the normaliser gives a copy whose id is in use a new one).
      asOneStep(editor, () => {
        for (let i = run.to; i >= run.from; i--) Transforms.removeNodes(editor, { at: [i] });
        Transforms.insertNodes(editor, blocks, { at: [run.from] });
      });
      Transforms.select(editor, Editor.end(editor, [run.from + blocks.length - 1]));
      return true;
    }
    const data = event.clipboardData;
    removeRun(editor, run, true);
    ReactEditor.insertData(editor as ReactEditor, data);
    return true;
  }
  return false;
}
