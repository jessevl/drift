/**
 * @file usePhotosBoxSelection.ts
 * @description Box selection for the Photos timeline (desktop mouse): pressing in the gaps between tiles, the margins or the day headers' empty space and dragging draws a rectangle that selects the photos it touches, like Drive's box selection. Near the top or bottom edge of the list the view scrolls on its own, and photos that scroll out of the rendered rows keep what the box last decided for them, so a long sweep selects across days. Shift or Cmd/Ctrl adds to the selection; a plain click on empty space clears it. Touch keeps its own gestures (scroll, long press).
 * Based on useBoxSelection (items/children).
 *
 * Used by: PhotosView.
 */
import { useEffect, useRef, useState, type MouseEvent, type PointerEvent, type RefObject } from "react";

export interface PhotosBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface Options {
  scrollRef: RefObject<HTMLElement | null>;
  /** The photos the box touches so far; `additive` keeps the earlier selection. */
  onSelect: (ids: string[], additive: boolean) => void;
  onClear: () => void;
  onStart: () => void;
}

const THRESHOLD = 4;
/** How close to the top or bottom edge of the view the pointer starts to scroll it, and the fastest step per frame. */
const EDGE = 56;
const MAX_STEP = 22;
/** What a press must not start a box on: tiles (they open, select and drag), controls and the scrubber. */
const IGNORED = "[data-photo-id], [data-no-box], button, input, a, [role='slider'], [data-photo-card]";

const stopSelecting = (event: Event) => event.preventDefault();

/** The scroll step for a pointer `y` pixels below the top of a view `height` high: negative (up) within the top edge band, positive within the bottom one, faster the closer to the edge (or past it), 0 between. */
export function edgeStep(y: number, height: number): number {
  const depth = y < EDGE ? y - EDGE : y > height - EDGE ? y - (height - EDGE) : 0;
  return Math.round((Math.min(EDGE, Math.abs(depth)) / EDGE) * MAX_STEP) * Math.sign(depth);
}

export function usePhotosBoxSelection({ scrollRef, onSelect, onClear, onStart }: Options) {
  const [box, setBox] = useState<PhotosBox | null>(null);
  const drag = useRef<{ x: number; y: number; additive: boolean; moved: boolean; clientX: number; clientY: number } | null>(null);
  const hits = useRef(new Set<string>());
  const frame = useRef(0);
  const latest = useRef({ onSelect, onClear, onStart });
  useEffect(() => {
    latest.current = { onSelect, onClear, onStart };
  });

  const toContent = (el: HTMLElement, clientX: number, clientY: number) => {
    const rect = el.getBoundingClientRect();
    return { x: clientX - rect.left + el.scrollLeft, y: clientY - rect.top + el.scrollTop };
  };

  /** Re-draws the rectangle and re-decides every rendered photo; the ones out of the rendered rows keep their last answer. */
  const update = () => {
    const el = scrollRef.current;
    const origin = drag.current;
    if (!el || !origin) return;
    const point = toContent(el, origin.clientX, origin.clientY);
    const next = { left: Math.min(origin.x, point.x), top: Math.min(origin.y, point.y), width: Math.abs(point.x - origin.x), height: Math.abs(point.y - origin.y) };
    setBox(next);
    const container = el.getBoundingClientRect();
    for (const node of el.querySelectorAll<HTMLElement>("[data-photo-id]")) {
      const id = node.dataset.photoId;
      if (!id) continue;
      const rect = node.getBoundingClientRect();
      const left = rect.left - container.left + el.scrollLeft;
      const top = rect.top - container.top + el.scrollTop;
      const touches = left < next.left + next.width && left + rect.width > next.left && top < next.top + next.height && top + rect.height > next.top;
      if (touches) hits.current.add(id);
      else hits.current.delete(id);
    }
    latest.current.onSelect([...hits.current], origin.additive);
  };

  const stopScrolling = () => {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
  };
  /** One frame of edge scrolling while the pointer rests near an edge. */
  const scrollTick = () => {
    frame.current = 0;
    const el = scrollRef.current;
    const origin = drag.current;
    if (!el || !origin?.moved) return;
    const rect = el.getBoundingClientRect();
    const step = edgeStep(origin.clientY - rect.top, rect.height);
    if (step === 0) return;
    const before = el.scrollTop;
    el.scrollTop += step;
    if (el.scrollTop !== before) update();
    frame.current = requestAnimationFrame(scrollTick);
  };

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    const el = scrollRef.current;
    if (!el || event.button !== 0 || event.pointerType !== "mouse" || (event.target as HTMLElement).closest(IGNORED)) return;
    const point = toContent(el, event.clientX, event.clientY);
    drag.current = { ...point, clientX: event.clientX, clientY: event.clientY, additive: event.shiftKey || event.metaKey || event.ctrlKey, moved: false };
    hits.current.clear();
    el.setPointerCapture(event.pointerId);
    document.addEventListener("selectstart", stopSelecting);
    // The press lands on empty space: the grid takes the focus so Delete, Ctrl+A and Escape act on the box.
    el.querySelector<HTMLElement>('[role="grid"]')?.focus({ preventScroll: true });
    latest.current.onStart();
  };

  const onMouseDown = (event: MouseEvent<HTMLElement>) => {
    if (event.button === 0 && !(event.target as HTMLElement).closest(IGNORED)) event.preventDefault();
  };

  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const el = scrollRef.current;
    const origin = drag.current;
    if (!el || !origin) return;
    origin.clientX = event.clientX;
    origin.clientY = event.clientY;
    const point = toContent(el, event.clientX, event.clientY);
    if (!origin.moved && Math.hypot(point.x - origin.x, point.y - origin.y) < THRESHOLD) return;
    origin.moved = true;
    update();
    if (frame.current === 0) frame.current = requestAnimationFrame(scrollTick);
  };

  const end = (event: PointerEvent<HTMLElement>) => {
    const origin = drag.current;
    drag.current = null;
    stopScrolling();
    setBox(null);
    document.removeEventListener("selectstart", stopSelecting);
    if (scrollRef.current?.hasPointerCapture(event.pointerId)) scrollRef.current.releasePointerCapture(event.pointerId);
    if (origin && !origin.moved && !origin.additive) latest.current.onClear();
  };

  return { box, handlers: { onMouseDown, onPointerDown, onPointerMove, onPointerUp: end, onPointerCancel: end } };
}
