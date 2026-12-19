/**
 * @file useMarginSelect.ts
 * @description Selecting whole blocks with the mouse: a press in the page's margin
 * (beside or under the text, not in it) and a drag draw a box, and every block the box reaches vertically is selected. A press in
 * the text stays the browser's own (a text selection, which reaches across blocks in one editor).
 * Used by: PageChrome (desktop).
 */
import { useEffect, useState } from 'react';
import type { Editor } from 'slate';
import { ReactEditor } from 'slate-react';
import { blockSelectionOf } from './blockSelection';
import { pageOf } from './blockKeys';
import { blockElements } from '../columns/columnDrag';

/** How far the pointer moves before a press becomes a box. */
const THRESHOLD = 5;
/** What a press there does on its own: never a box. */
const INTERACTIVE = 'button, a[href], input, textarea, select, [role="menu"], [role="dialog"], [data-floating-panel], [data-block-chrome]';

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function useMarginSelect(editor: Editor, enabled: boolean): Box | null {
  const [box, setBox] = useState<Box | null>(null);

  useEffect(() => {
    if (!enabled) return undefined;
    const onDown = (event: MouseEvent) => {
      const page = pageOf(editor);
      const scroller = page?.closest<HTMLElement>('[data-page-scroll]');
      const target = event.target instanceof Element ? event.target : null;
      if (!page || !scroller || !target || event.button !== 0 || event.shiftKey || !scroller.contains(target)) return;
      if (page.contains(target) || target.closest(INTERACTIVE) || target.closest('[contenteditable="true"]')) return;
      const pageBox = page.getBoundingClientRect();
      // Only beside or just under the page's blocks (the title above and what follows the page keep their own presses).
      if (event.clientY < pageBox.top - 8 || event.clientY > pageBox.bottom + 160) return;
      const start = { x: event.clientX, y: event.clientY };
      let started = false;
      const onMove = (move: MouseEvent) => {
        if (!started && Math.hypot(move.clientX - start.x, move.clientY - start.y) < THRESHOLD) return;
        if (!started) {
          started = true;
          window.getSelection()?.removeAllRanges();
          ReactEditor.focus(editor as ReactEditor);
        }
        move.preventDefault();
        const top = Math.min(start.y, move.clientY);
        const bottom = Math.max(start.y, move.clientY);
        setBox({ left: Math.min(start.x, move.clientX), top, width: Math.abs(move.clientX - start.x), height: bottom - top });
        const hit = blockElements(page, editor)
          .map((element, index) => ({ index, rect: element.getBoundingClientRect() }))
          .filter(({ rect }) => rect.bottom > top && rect.top < bottom);
        const first = hit[0];
        const last = hit[hit.length - 1];
        if (first && last) blockSelectionOf(editor).selectRun({ from: first.index, to: last.index });
        else blockSelectionOf(editor).clear();
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove, true);
        window.removeEventListener('mouseup', onUp, true);
        setBox(null);
      };
      // The press would start a text selection or take the focus from the page.
      event.preventDefault();
      window.addEventListener('mousemove', onMove, true);
      window.addEventListener('mouseup', onUp, true);
    };
    document.addEventListener('mousedown', onDown, true);
    return () => document.removeEventListener('mousedown', onDown, true);
  }, [editor, enabled]);

  return box;
}
