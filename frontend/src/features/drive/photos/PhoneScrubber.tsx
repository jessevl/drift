/**
 * @file PhoneScrubber.tsx
 * @description The date jump for a phone, as in Google Photos: while the timeline scrolls, a thumb appears at the right edge at the place of the month in view; hold it and drag up or down and a bubble names the month under the finger; letting go jumps there (the desktop scrubber's rule: the same model, the same jump). It fades a moment after scrolling stops. Only the thumb takes touches, so the photos under the edge stay tappable.
 * Used by: PhotosView.
 */
import { useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import { monthLabel } from "./photoFacts";
import { monthAtPosition, positionOfMonth, type ScrubberModel } from "./scrubberModel";

interface PhoneScrubberProps {
  model: ScrubberModel;
  /** The month at the top of the viewport. */
  current: string | null;
  onJump: (month: string) => void;
  /** The element that scrolls; its scrolling shows the thumb. */
  scrollRef: RefObject<HTMLElement | null>;
}

/** How long the thumb stays after the last scroll. */
const LINGER_MS = 1600;

export function PhoneScrubber({ model, current, onJump, scrollRef }: PhoneScrubberProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [scrolling, setScrolling] = useState(false);
  const [dragMonth, setDragMonth] = useState<string | null>(null);
  const [dragY, setDragY] = useState(0);
  const dragging = useRef(false);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onScroll = () => {
      setScrolling(true);
      clearTimeout(timer);
      timer = setTimeout(() => !dragging.current && setScrolling(false), LINGER_MS);
    };
    element.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      element.removeEventListener("scroll", onScroll);
      clearTimeout(timer);
    };
  }, [scrollRef]);

  if (model.months.length === 0) return null;

  const place = (event: PointerEvent): string | null => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.height === 0) return null;
    const y = Math.min(rect.height, Math.max(0, event.clientY - rect.top));
    setDragY(y);
    const month = monthAtPosition(model, y / rect.height);
    setDragMonth(month);
    return month;
  };

  const shown = dragMonth ?? current;
  const at = (shown ? positionOfMonth(model, shown) : null) ?? 0;
  const visible = scrolling || dragMonth !== null;

  return (
    <div
      ref={trackRef}
      data-testid="phone-scrubber"
      className="pointer-events-none absolute bottom-[116px] right-0 top-[calc(var(--photos-top,var(--stage-top))+12px)] z-10 w-12 select-none md:hidden"
    >
      <div
        role="slider"
        aria-label="Date"
        aria-orientation="vertical"
        aria-valuemin={0}
        aria-valuemax={model.months.length - 1}
        aria-valuenow={Math.max(0, model.months.findIndex((m) => m.month <= (current ?? "")))}
        aria-valuetext={shown ? monthLabel(shown) : ""}
        data-testid="phone-scrubber-thumb"
        style={{ top: dragMonth !== null ? dragY : `${at * 100}%` }}
        className={`absolute right-0 flex h-14 w-12 -translate-y-1/2 touch-none items-center justify-end pr-1 transition-opacity duration-200 ${visible ? "pointer-events-auto opacity-100" : "opacity-0"}`}
        onPointerDown={(event) => {
          dragging.current = true;
          event.currentTarget.setPointerCapture(event.pointerId);
          place(event);
        }}
        onPointerMove={(event) => dragging.current && place(event)}
        onPointerUp={(event) => {
          if (!dragging.current) return;
          dragging.current = false;
          const month = place(event);
          setDragMonth(null);
          if (month && month !== current) onJump(month);
        }}
        onPointerCancel={() => {
          dragging.current = false;
          setDragMonth(null);
        }}
      >
        {dragMonth !== null ? (
          <span
            data-testid="scrubber-bubble"
            className="pointer-events-none absolute right-12 whitespace-nowrap rounded-[10px] bg-[var(--ink)] px-3 py-2 text-[13px] font-semibold text-[var(--paper)] shadow-[var(--shadow-float)]"
          >
            {monthLabel(dragMonth)}
          </span>
        ) : null}
        <span aria-hidden="true" className="h-10 w-1.5 rounded-full bg-[var(--coral)] shadow-[0_0_0_1px_var(--paper)]" />
      </div>
    </div>
  );
}
