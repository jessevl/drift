/**
 * @file TableScrollRail.tsx
 * @description The scroll bar drawn under a wide table: a rail with a thumb as wide as the share of the table in view, moved with the scroll and draggable (a click on the rail pages there). It stands in for the system bar, which macOS overlay bars and some browsers hide until you scroll, so a table that goes on past the column always says so in both themes.
 */
import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react';

/** Writes the thumb's size and place from the box's scroll, without a React render per scroll event. */
function place(box: HTMLElement, thumb: HTMLElement): void {
  const share = box.clientWidth / Math.max(box.scrollWidth, 1);
  const room = box.scrollWidth - box.clientWidth;
  thumb.style.width = `${Math.max(share * 100, 8)}%`;
  thumb.style.left = `${room > 0 ? (box.scrollLeft / room) * (100 - Math.max(share * 100, 8)) : 0}%`;
}

/** Scrolls the box sideways; outside the component, since the box is a prop. */
function scrollBoxTo(box: HTMLElement, left: number): void {
  box.scrollLeft = left;
}

export function TableScrollRail({ box }: { box: HTMLDivElement }) {
  const rail = useRef<HTMLDivElement | null>(null);
  const thumb = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const knob = thumb.current;
    if (!knob) return undefined;
    const update = () => place(box, knob);
    update();
    box.addEventListener('scroll', update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(box);
    for (const child of Array.from(box.children)) observer.observe(child);
    return () => {
      box.removeEventListener('scroll', update);
      observer.disconnect();
    };
  }, [box]);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const track = rail.current;
    const knob = thumb.current;
    if (!track || !knob || event.button !== 0) return;
    event.preventDefault();
    const width = track.getBoundingClientRect().width;
    const perPixel = box.scrollWidth / Math.max(width, 1);
    if (event.target !== knob) {
      // A click beside the thumb centres it there, like a page step on a system bar.
      const x = event.clientX - track.getBoundingClientRect().left;
      scrollBoxTo(box, x * perPixel - box.clientWidth / 2);
    }
    const startX = event.clientX;
    const startLeft = box.scrollLeft;
    track.setPointerCapture(event.pointerId);
    const move = (next: PointerEvent) => {
      scrollBoxTo(box, startLeft + (next.clientX - startX) * perPixel);
    };
    const end = () => {
      track.removeEventListener('pointermove', move);
      track.removeEventListener('pointerup', end);
      track.removeEventListener('pointercancel', end);
    };
    track.addEventListener('pointermove', move);
    track.addEventListener('pointerup', end);
    track.addEventListener('pointercancel', end);
  };

  return (
    <div
      ref={rail}
      contentEditable={false}
      aria-hidden
      data-testid="table-scroll-rail"
      onPointerDown={onPointerDown}
      className="yoopta-table-rail relative mb-1 h-3 cursor-pointer select-none"
    >
      <div className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full" style={{ backgroundColor: 'var(--color-surface-tertiary)' }} />
      <div ref={thumb} className="absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full" style={{ backgroundColor: 'var(--color-text-tertiary)' }} />
    </div>
  );
}
