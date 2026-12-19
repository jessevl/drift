/**
 * @file usePageFocus.ts
 * @description Where the caret goes in the page without a click: a page opened to be written in
 * ("Open today", the journal's arrows: `requestBodyFocus`) gets it on its first empty line, else in a new line after its last block
 * (editor/placeToWrite); Enter in the page title (FOCUS_BODY_EVENT) puts it at the start of the first block. The
 * page is one editable, so the keys typed right after the title's Enter land in it as they come: nothing has to hold them.
 * Used by: PageSurface.
 */
import { useEffect } from 'react';
import { Editor, Node, Transforms } from 'slate';
import { ReactEditor } from 'slate-react';
import { clearBodyFocusRequest, FOCUS_BODY_EVENT, hasBodyFocusRequest } from '@/editor/focusBodyEvent';
import { placeToWrite } from '@/editor/placeToWrite';
import { paragraphBlock } from './commands';
import { isBlockElement } from './types';

/** The caret at the end of the block at `index`, with the focus in the page. */
export function caretAtEnd(editor: Editor & ReactEditor, index: number): void {
  Transforms.select(editor, Editor.end(editor, [index]));
  ReactEditor.focus(editor);
}

/** Puts the caret where the page was asked to take it; nothing in a read-only page. */
export function usePageFocus(editor: Editor & ReactEditor, itemId: string, readOnly: boolean): void {
  // A page opened to be written in: the editor needs a moment after it mounts before it takes the focus (and a strict-mode remount
  // just schedules it again).
  useEffect(() => {
    if (readOnly || !hasBodyFocusRequest(itemId)) return;
    const timer = setTimeout(() => {
      const blocks = editor.children.filter(isBlockElement).map((block, order) => ({ id: block.blockId, type: block.blockType, order, text: Node.string(block) }));
      const place = placeToWrite(blocks);
      if (!place) return;
      clearBodyFocusRequest(itemId);
      const id = 'after' in place ? place.after : place.id;
      const index = editor.children.findIndex((node) => isBlockElement(node) && node.blockId === id);
      if (index < 0) return;
      if ('after' in place) {
        Transforms.insertNodes(editor, paragraphBlock(), { at: [index + 1] });
        caretAtEnd(editor, index + 1);
      } else caretAtEnd(editor, index);
    }, 120);
    return () => clearTimeout(timer);
  }, [editor, itemId, readOnly]);

  // Enter in the title moves on into the body, at the start of its first block (the title then saves the name on its blur).
  useEffect(() => {
    if (readOnly) return;
    const toFirstBlock = () => {
      if (editor.children.length === 0) return;
      const start = Editor.start(editor, [0]);
      Transforms.select(editor, start);
      // At once, in the title's keydown: ReactEditor.focus waits while operations are pending (the select above), and the keys
      // typed straight after the Enter must already find the caret in the block. The block is drawn, so its DOM point exists.
      try {
        const range = ReactEditor.toDOMRange(editor, { anchor: start, focus: start });
        ReactEditor.toDOMNode(editor, editor).focus({ preventScroll: true });
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      } catch {
        ReactEditor.focus(editor);
      }
    };
    document.addEventListener(FOCUS_BODY_EVENT, toFirstBlock);
    return () => document.removeEventListener(FOCUS_BODY_EVENT, toFirstBlock);
  }, [editor, readOnly]);
}
