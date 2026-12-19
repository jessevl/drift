/**
 * @file useClickBelow.ts
 * @description Input on the page stage around the editor, where the editor's own handlers never see it: a click in the white space under the last block (from right under its text down to the bottom of the stage, also on a short page) puts the caret at the end of the page as in Notion, and Ctrl+End / Ctrl+Home with the focus on the page body jump to the page's ends. The surface's own trailing space only covers the first stretch under the text; a click further down landed on the scroll area, which took the focus and dropped what was typed next.
 * Used by: page-editor/useStageInput.
 */
import { useEffect, type RefObject } from 'react';
import { onEdgeRequest, takeEdgeRequest } from '@/editor/edgeRequest';
import { edgeKey } from '@/editor/setup/edgeKey';

/**
 * Whether a click on `target` is a click on empty page: the stage itself, one of the plain wrappers around the editor, or the editor's own
 * padding and grid under the blocks (the 4 to 24 px right under the last line), never a block, the title, a link, a button or the page's links below.
 */
function isEmptyStage(target: EventTarget | null, area: HTMLElement, scroller: HTMLElement): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target === scroller || (target.contains(area) && scroller.contains(target))) return true;
  return area.contains(target) && target.closest('[data-yoopta-block], button, a, input, [role="dialog"], [contenteditable="true"]') === null;
}

/** The bottom of the lowest block on screen (a column can end lower than the last block), or of the area when it has none. */
function blocksBottom(area: HTMLElement): number {
  let bottom = Number.NEGATIVE_INFINITY;
  for (const block of area.querySelectorAll<HTMLElement>('[data-yoopta-block]')) bottom = Math.max(bottom, block.getBoundingClientRect().bottom);
  return Number.isFinite(bottom) ? bottom : area.getBoundingClientRect().bottom;
}

/** How far the pointer may move between press and release for it to count as a click rather than a drag. */
const CLICK_SLOP = 5;

/**
 * Calls `onBelow` for a click on the empty stage under the editor. Clicks on the title, the margins beside the text and drags (a text
 * selection) are left alone. A press and release, not the `click` event, so a drag can be told from a click.
 */
export function useClickBelow(areaRef: RefObject<HTMLElement | null>, onBelow: () => void, enabled: boolean): void {
  useEffect(() => {
    const area = areaRef.current;
    const scroller = area?.closest<HTMLElement>('[data-page-scroll]') ?? null;
    if (!area || !scroller || !enabled) return undefined;
    let pressed: { x: number; y: number } | null = null;
    const onDown = (event: MouseEvent) => {
      pressed = null;
      if (event.button !== 0 || event.shiftKey || event.metaKey || event.ctrlKey) return;
      if (!isEmptyStage(event.target, area, scroller) || event.clientY <= blocksBottom(area)) return;
      pressed = { x: event.clientX, y: event.clientY };
    };
    const onUp = (event: MouseEvent) => {
      const press = pressed;
      pressed = null;
      if (!press || event.button !== 0) return;
      if (Math.abs(event.clientX - press.x) > CLICK_SLOP || Math.abs(event.clientY - press.y) > CLICK_SLOP) return;
      onBelow();
    };
    scroller.addEventListener('mousedown', onDown);
    document.addEventListener('mouseup', onUp);
    return () => {
      scroller.removeEventListener('mousedown', onDown);
      document.removeEventListener('mouseup', onUp);
    };
  }, [areaRef, onBelow, enabled]);
}

/**
 * Ctrl+Home / Ctrl+End (Cmd+Up / Cmd+Down) with the focus on the page body, where a click on blank page left it (the editor's own key handler never sees the key there), or in the Pages tree: the caret goes to the start or the end of the page, so the next Enter or letters land in a block.
 */
export function useEdgeKeysOnStage(areaRef: RefObject<HTMLElement | null>, itemId: string, jump: (edge: 'start' | 'end') => void, typeAtCaret: (text: string) => void, enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return undefined;
    const onKey = (event: KeyboardEvent) => {
      const area = areaRef.current;
      if (!area || event.defaultPrevented || event.shiftKey || event.altKey || area.contains(event.target as Node | null)) return;
      const target = event.target;
      if (target !== document.body && !(target instanceof HTMLElement && target.matches('main, [data-page-scroll]'))) return;
      const edge = edgeKey(event);
      if (!edge) return;
      event.preventDefault();
      jump(edge);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [areaRef, jump, enabled]);

  // The same keys pressed in the Pages tree (editor/edgeRequest): taken once the page is drawn, or at once when it already is, and the letters typed meanwhile are typed at the caret.
  useEffect(() => {
    if (!enabled) return undefined;
    let frame = 0;
    const take = () => {
      const request = takeEdgeRequest(itemId);
      if (!request) return;
      jump(request.edge);
      if (request.typed !== '') typeAtCaret(request.typed);
    };
    // A page that has just opened takes the caret a few frames after it mounts.
    frame = requestAnimationFrame(() => (frame = requestAnimationFrame(take)));
    const stop = onEdgeRequest((id) => id === itemId && take());
    return () => {
      cancelAnimationFrame(frame);
      stop();
    };
  }, [itemId, jump, typeAtCaret, enabled]);
}
