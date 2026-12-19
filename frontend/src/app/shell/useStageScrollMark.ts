/**
 * @file useStageScrollMark.ts
 * @description Marks the stage's scroll box with `data-has-stage-scroll` while a view inside it scrolls on its own (`[data-stage-scroll]`, Frameer's `stageScroll`), so the box drops its own top and bottom insets for that view. Not a `:not(:has([data-stage-scroll]))` rule on the box: with `:has()` the browser re-checks the box on every insertion below it, and a mounting view (Today at 4x) paid for it in one long style pass. A MutationObserver answers before the frame paints, and it only looks again when elements come or go or the marker itself changes.
 * Used by: the app shell's stage.
 */
import { useLayoutEffect, type RefObject } from 'react';

const MARK = 'data-has-stage-scroll';
const MARKER = 'data-stage-scroll';

export function useStageScrollMark(box: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const check = () => {
      const has = el.querySelector(`[${MARKER}]`) !== null;
      if (has !== el.hasAttribute(MARK)) el.toggleAttribute(MARK, has);
    };
    check();
    const observer = new MutationObserver((records) => {
      // Text and other attributes cannot change the answer; elements coming, going or the marker changing can.
      const relevant = records.some((record) => record.type === 'attributes' || [...record.addedNodes, ...record.removedNodes].some((node) => node.nodeType === Node.ELEMENT_NODE));
      if (relevant) check();
    });
    observer.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: [MARKER] });
    return () => observer.disconnect();
  }, [box]);
}
