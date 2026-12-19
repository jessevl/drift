/**
 * @file useCaretInView.ts
 * @description Keeps the caret and the line being typed clear of what floats over the page: the status line at the stage's foot on desktop, the tab bar, the phone's format bar and the on-screen keyboard (the visual viewport) on a phone, and the bar at the top. The browser only scrolls a caret into the scroll box, which knows nothing about floating chrome, so writing at the end of a long page went on under the status line.
 * It acts on caret moves that come from the keyboard, a paste or an edge jump (not on a click, which would make the page jump under the pointer), and again while the keyboard slides in.
 * Used by: page-editor's PageSurface.
 */
import { useCallback, useEffect, useRef, type RefObject } from 'react';

/** How far the caret's line stays from the edge of the chrome. */
const MARGIN = 24;
/** How long after a key, an input or a paste a caret move counts as theirs. */
const ARMED_MS = 1500;
/** Chrome that floats over the foot of the stage: the desktop status line, the phone tab bar, and the phone format bar (`data-floating-foot`). */
const FOOT_CHROME = '[data-stage-status], .fr-tabs, [data-floating-foot]';

/** The rectangle of the caret (or of the focus end of a selection), or of its block when the range has none (an empty line). */
function caretRect(area: HTMLElement): DOMRect | null {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || !selection.focusNode || !area.contains(selection.focusNode)) return null;
  const range = document.createRange();
  range.setStart(selection.focusNode, selection.focusOffset);
  range.collapse(true);
  const rect = range.getClientRects()[0] ?? range.getBoundingClientRect();
  if (rect && rect.height > 0) return rect;
  const node = selection.focusNode;
  const element = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
  return element?.getBoundingClientRect() ?? null;
}

/** A CSS length custom property of `element` in px (0 when unset). */
function lengthVar(element: Element, name: string): number {
  return Number.parseFloat(getComputedStyle(element).getPropertyValue(name)) || 0;
}

/** Scrolls the page's scroll box so the caret sits between the top bar and the highest chrome at the foot, MARGIN clear of each. */
export function revealCaret(area: HTMLElement): void {
  const scroller = area.closest<HTMLElement>('[data-page-scroll]');
  const rect = caretRect(area);
  if (!scroller || !rect) return;
  const box = scroller.getBoundingClientRect();
  const viewport = window.visualViewport;
  let floor = Math.min(box.bottom - lengthVar(scroller, '--stage-bottom'), viewport ? viewport.offsetTop + viewport.height : window.innerHeight);
  for (const chrome of document.querySelectorAll(FOOT_CHROME)) {
    const edge = chrome.getBoundingClientRect();
    // Only chrome that is drawn and sits in the lower half of the scroll box is at its foot.
    if (edge.height > 0 && edge.top > box.top + box.height / 2) floor = Math.min(floor, edge.top);
  }
  const ceiling = box.top + lengthVar(scroller, '--stage-top');
  if (rect.bottom > floor - MARGIN) scroller.scrollBy({ top: rect.bottom - floor + MARGIN });
  else if (rect.top < ceiling + MARGIN) scroller.scrollBy({ top: rect.top - ceiling - MARGIN });
}

/** Returns `arm`, which makes the next caret moves count as the keyboard's (an edge jump that arrives once the page is drawn). */
export function useCaretInView(areaRef: RefObject<HTMLElement | null>, enabled: boolean): () => void {
  const armedAt = useRef(0);
  const arm = useCallback(() => void (armedAt.current = performance.now()), []);
  useEffect(() => {
    if (!enabled) return undefined;
    let frame = 0;
    const run = () => {
      frame = 0;
      const area = areaRef.current;
      if (area && performance.now() - armedAt.current < ARMED_MS) revealCaret(area);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(run);
    };
    const onKey = (event: KeyboardEvent) => {
      // A modifier alone moves nothing; everything else (letters, Enter, arrows, Page Down, Ctrl+End) may move the caret.
      if (!['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) arm();
    };
    const onInput = () => {
      arm();
      schedule();
    };
    // A click places the caret where the pointer is: the page must not move under it.
    const onPointer = () => void (armedAt.current = 0);
    const onResize = () => {
      if (!areaRef.current?.contains(document.activeElement)) return;
      arm();
      schedule();
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('paste', onInput, true);
    document.addEventListener('input', onInput, true);
    document.addEventListener('selectionchange', schedule);
    document.addEventListener('pointerdown', onPointer, true);
    window.visualViewport?.addEventListener('resize', onResize);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('paste', onInput, true);
      document.removeEventListener('input', onInput, true);
      document.removeEventListener('selectionchange', schedule);
      document.removeEventListener('pointerdown', onPointer, true);
      window.visualViewport?.removeEventListener('resize', onResize);
    };
  }, [areaRef, enabled, arm]);
  return arm;
}
