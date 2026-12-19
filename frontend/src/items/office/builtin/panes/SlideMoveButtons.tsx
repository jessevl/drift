/**
 * @file SlideMoveButtons.tsx
 * @description Move earlier / Move later for the current slide, shown on a phone next to the slide strip's Add and Delete. The strip reorders by HTML drag and drop, which touch screens do not reliably start, and by Alt+Arrow on a focused thumbnail; these buttons send that Alt+Arrow to the current thumbnail, so the move goes through the editor's own path (undo, dirty state, strip order).
 *
 * BetterOffice 0.6.1 has no move-slide command for hosts, so the buttons are portalled into the strip's button column and find
 * the current thumbnail by `aria-current`. PptxPane.css shows them only on a narrow pane.
 * Used by: PptxPane.
 */
import { useEffect, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight } from '@/items/icons/lucide';
import { PPTX_DOM, PPTX_MOVE_KEYS } from '../boContract';

const THUMBS = PPTX_DOM.thumb;

interface Strip {
  column: HTMLElement | null;
  index: number;
  count: number;
}

function readStrip(root: HTMLElement): Strip {
  const thumbs = [...root.querySelectorAll<HTMLElement>(THUMBS)];
  return {
    column: root.querySelector<HTMLElement>(PPTX_DOM.stripButtons),
    index: thumbs.findIndex((thumb) => thumb.getAttribute('aria-current') === 'page'),
    count: thumbs.length,
  };
}

function sameStrip(a: Strip, b: Strip) {
  return a.column === b.column && a.index === b.index && a.count === b.count;
}

/** Sends the strip's own reorder key to the current thumbnail, then keeps it in view. */
function moveCurrent(root: HTMLElement, by: -1 | 1) {
  const current = root.querySelector<HTMLElement>(`${THUMBS}[aria-current="page"]`);
  if (!current) return;
  current.dispatchEvent(new KeyboardEvent('keydown', { ...PPTX_MOVE_KEYS[by < 0 ? 'earlier' : 'later'], bubbles: true, cancelable: true }));
}

export function SlideMoveButtons({ rootRef }: { rootRef: RefObject<HTMLElement | null> }) {
  const [strip, setStrip] = useState<Strip>({ column: null, index: -1, count: 0 });

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    const update = () => setStrip((old) => {
      const next = readStrip(root);
      return sameStrip(old, next) ? old : next;
    });
    update();
    const observer = new MutationObserver(update);
    observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-current'] });
    return () => observer.disconnect();
  }, [rootRef]);

  // Keep the moved slide's thumbnail on screen in the sideways strip.
  useEffect(() => {
    rootRef.current?.querySelector<HTMLElement>(`${THUMBS}[aria-current="page"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [rootRef, strip.index]);

  if (!strip.column) return null;
  const move = (by: -1 | 1) => {
    if (rootRef.current) moveCurrent(rootRef.current, by);
  };
  return createPortal(
    <div className="drift-pptx-move" data-testid="pptx-move-slide">
      <button type="button" aria-label="Move slide earlier" title="Move slide earlier" disabled={strip.index <= 0} onClick={() => move(-1)}>
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
      </button>
      <button type="button" aria-label="Move slide later" title="Move slide later" disabled={strip.index < 0 || strip.index >= strip.count - 1} onClick={() => move(1)}>
        <ChevronRight className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>,
    strip.column,
  );
}
