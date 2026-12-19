/**
 * @file useBoxSelection.ts
 * @description Box selection: drag on empty space to draw a rectangle that selects the rows and tiles it touches. With Shift or Cmd/Ctrl it adds to the selection; a plain click on empty space clears it. Works on what is rendered, which with virtualization is the rows in view.
 * Based on planneer@a73f6b2:frontend/src/hooks/useDragAndDrop.ts (pointer tracking)
 *
 * Used by: ChildrenView.
 */
import { useRef, useState, type MouseEvent, type PointerEvent, type RefObject } from 'react';

/** The rectangle being drawn, in the scroll container's content coordinates. */
export interface SelectionBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface Options {
  scrollRef: RefObject<HTMLElement | null>;
  /** The ids whose rows or tiles touch the box. `additive` keeps the earlier selection. */
  onSelect: (ids: string[], additive: boolean) => void;
  onClear: () => void;
  /** A press began on empty space; the caller remembers the selection that Shift and Cmd/Ctrl add to. */
  onStart?: () => void;
}

/** Distance the pointer must move before a press becomes a box. */
const THRESHOLD = 4;
/** Things a press on must not start a box. `data-no-box` marks content that handles its own pointer (a page's editor in the index slot). */
const IGNORED = '[data-no-box], [data-item-id], button, input, a, [role="columnheader"], [role="rowheader"]';

const stopSelecting = (event: Event) => event.preventDefault();

export function useBoxSelection({ scrollRef, onSelect, onClear, onStart }: Options) {
  const [box, setBox] = useState<SelectionBox | null>(null);
  const start = useRef<{ x: number; y: number; additive: boolean; moved: boolean } | null>(null);

  const toContent = (el: HTMLElement, clientX: number, clientY: number) => {
    const rect = el.getBoundingClientRect();
    return { x: clientX - rect.left + el.scrollLeft, y: clientY - rect.top + el.scrollTop };
  };

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    const el = scrollRef.current;
    if (!el || event.button !== 0 || (event.target as HTMLElement).closest(IGNORED)) return;
    const point = toContent(el, event.clientX, event.clientY);
    start.current = { ...point, additive: event.shiftKey || event.metaKey || event.ctrlKey, moved: false };
    el.setPointerCapture(event.pointerId);
    document.addEventListener('selectstart', stopSelecting);
    // The press lands on the empty scroll area, not on the list: the list takes the focus so Delete, Cmd+C and the arrows act on the box.
    el.querySelector<HTMLElement>('[role="grid"]')?.focus({ preventScroll: true });
    onStart?.();
  };

  /** Dragging a box must not paint the page text as selected (the selection pill's labels, the rows' names). */
  const onMouseDown = (event: MouseEvent<HTMLElement>) => {
    if (event.button === 0 && !(event.target as HTMLElement).closest(IGNORED)) event.preventDefault();
  };

  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const el = scrollRef.current;
    const origin = start.current;
    if (!el || !origin) return;
    const point = toContent(el, event.clientX, event.clientY);
    if (!origin.moved && Math.hypot(point.x - origin.x, point.y - origin.y) < THRESHOLD) return;
    origin.moved = true;

    const next = { left: Math.min(origin.x, point.x), top: Math.min(origin.y, point.y), width: Math.abs(point.x - origin.x), height: Math.abs(point.y - origin.y) };
    setBox(next);

    const containerRect = el.getBoundingClientRect();
    const ids: string[] = [];
    for (const node of el.querySelectorAll<HTMLElement>('[data-item-id]')) {
      const rect = node.getBoundingClientRect();
      const left = rect.left - containerRect.left + el.scrollLeft;
      const top = rect.top - containerRect.top + el.scrollTop;
      if (left < next.left + next.width && left + rect.width > next.left && top < next.top + next.height && top + rect.height > next.top) {
        const id = node.dataset.itemId;
        if (id) ids.push(id);
      }
    }
    onSelect(ids, origin.additive);
  };

  const end = (event: PointerEvent<HTMLElement>) => {
    const origin = start.current;
    start.current = null;
    setBox(null);
    document.removeEventListener('selectstart', stopSelecting);
    scrollRef.current?.releasePointerCapture(event.pointerId);
    // A press on empty space that never became a box clears the selection.
    if (origin && !origin.moved && !origin.additive) onClear();
  };

  return { box, handlers: { onMouseDown, onPointerDown, onPointerMove, onPointerUp: end, onPointerCancel: end } };
}
