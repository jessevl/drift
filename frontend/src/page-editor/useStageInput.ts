/**
 * @file useStageInput.ts
 * @description Input on the page around the page editor (editor/setup/useClickBelow): a click under
 * the last block (the surface's trailing space, or the white stage below it down to the bottom) puts the caret in an empty last line,
 * and Ctrl+End / Ctrl+Home (Cmd+Down / Cmd+Up) with the focus on the page body or in the Pages tree (editor/edgeRequest) jump to the
 * page's ends, the letters typed meanwhile typed at the caret. The keys typed while the caret is on its way are held and typed after it
 * (keyHold). That empty last line takes no Enter until it is written in (trailingLine). Off in a read-only page.
 * Used by: PageSurface.
 */
import { useCallback, useEffect, type RefObject } from 'react';
import { Node, Transforms, type Editor } from 'slate';
import type { ReactEditor } from 'slate-react';
import { useClickBelow, useEdgeKeysOnStage } from '@/editor/setup/useClickBelow';
import { columnsOf } from './columns/columnStore';
import { paragraphBlock } from './commands';
import { holdKeysUntilFocused } from './keyHold';
import { jumpToEdge } from './text/textKeys';
import { markTrailingLine, trailingLineTakes } from './trailingLine';
import { isBlockElement, isVoidBlock } from './types';
import { caretAtEnd } from './usePageFocus';

/** The empty last line for the caret: the last block when it is an empty paragraph, else a new one after it. */
export function lastLine(editor: Editor & ReactEditor): void {
  holdKeysUntilFocused(editor);
  markTrailingLine(editor);
  const index = editor.children.length - 1;
  const last = editor.children[index];
  if (isBlockElement(last) && last.blockType === 'Paragraph' && !isVoidBlock(last) && Node.string(last) === '') return caretAtEnd(editor, index);
  // The new line does not join a column just because the last block is in one.
  columnsOf(editor).skipNextAutoJoin();
  Transforms.insertNodes(editor, paragraphBlock(), { at: [index + 1] });
  caretAtEnd(editor, index + 1);
}

export function useStageInput(editor: Editor & ReactEditor, itemId: string, areaRef: RefObject<HTMLElement | null>, readOnly: boolean): void {
  const below = useCallback(() => {
    window.getSelection()?.removeAllRanges();
    lastLine(editor);
  }, [editor]);
  useClickBelow(areaRef, below, !readOnly);
  useEffect(() => {
    const area = areaRef.current;
    if (!area || readOnly) return undefined;
    // Capture: before Slate's own Enter. PageChrome's window listener has copied the browser's selection into the editor by now.
    const onKey = (event: KeyboardEvent) => {
      if (!trailingLineTakes(editor, event)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    area.addEventListener('keydown', onKey, true);
    return () => area.removeEventListener('keydown', onKey, true);
  }, [areaRef, editor, readOnly]);
  const jump = useCallback(
    (edge: 'start' | 'end') => {
      holdKeysUntilFocused(editor);
      jumpToEdge(editor, edge);
    },
    [editor],
  );
  const typeAtCaret = useCallback((text: string) => editor.insertText(text), [editor]);
  useEdgeKeysOnStage(areaRef, itemId, jump, typeAtCaret, !readOnly);
}
