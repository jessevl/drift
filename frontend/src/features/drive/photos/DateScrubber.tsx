/**
 * @file DateScrubber.tsx
 * @description The date scrubber on the right edge of Photos: year labels sized by how many photos each holds with a dot per month, a coral marker at the month in view, and a dark bubble naming the month under the pointer. Pressing or dragging only moves the bubble; the jump happens on release. It is also one slider for keyboards and screen readers (`aria-valuetext` "October 2026"; arrows step a month, PageUp and PageDown a year).
 *
 * Used by: PhotosView.
 */
import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { monthLabel } from "./photoFacts";
import {
  monthAtPosition,
  positionOfMonth,
  stepMonth,
  stepYear,
  type ScrubberModel,
} from "./scrubberModel";

interface DateScrubberProps {
  model: ScrubberModel;
  /** The month at the top of the viewport. */
  current: string | null;
  onJump: (month: string) => void;
}

export function DateScrubber({ model, current, onJump }: DateScrubberProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [pointerMonth, setPointerMonth] = useState<string | null>(null);
  const [pointerY, setPointerY] = useState(0);
  const dragging = useRef(false);

  if (model.months.length === 0) return null;

  const place = (event: PointerEvent) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.height === 0) return null;
    const position = (event.clientY - rect.top) / rect.height;
    setPointerY(Math.min(rect.height, Math.max(0, event.clientY - rect.top)));
    const month = monthAtPosition(model, position);
    setPointerMonth(month);
    return month;
  };

  const shown = pointerMonth ?? current;
  const markerPosition = shown ? positionOfMonth(model, shown) : null;
  const index = current
    ? Math.max(
        0,
        model.months.findIndex((m) => m.month <= current),
      )
    : 0;
  const label = (month: string) => monthLabel(month);
  const pointerCount = pointerMonth !== null ? (model.months.find((m) => m.month === pointerMonth)?.count ?? null) : null;

  const onKeyDown = (event: KeyboardEvent) => {
    const from = current ?? model.months[0]?.month ?? "";
    let next: string | null = null;
    if (event.key === "ArrowUp" || event.key === "ArrowLeft")
      next = stepMonth(model, from, -1);
    else if (event.key === "ArrowDown" || event.key === "ArrowRight")
      next = stepMonth(model, from, 1);
    else if (event.key === "PageUp") next = stepYear(model, from, -1);
    else if (event.key === "PageDown") next = stepYear(model, from, 1);
    else if (event.key === "Home") next = model.months[0]?.month ?? null;
    else if (event.key === "End")
      next = model.months[model.months.length - 1]?.month ?? null;
    if (next === null) return;
    event.preventDefault();
    if (next !== current) onJump(next);
  };

  return (
    <nav
      aria-label="Jump to date"
      data-testid="date-scrubber"
      className="absolute bottom-0 right-0 top-[var(--stage-top)] z-10 hidden w-16 box-border select-none flex-col items-center py-[18px] md:flex"
    >
      <div
        ref={trackRef}
        className="relative min-h-0 w-full flex-1 touch-none"
        onPointerDown={(event) => {
          dragging.current = true;
          event.currentTarget.setPointerCapture(event.pointerId);
          place(event);
        }}
        onPointerMove={(event) => {
          if (dragging.current || event.pointerType === "mouse") place(event);
        }}
        onPointerUp={(event) => {
          if (!dragging.current) return;
          dragging.current = false;
          const month = place(event);
          if (month && month !== current) onJump(month);
          if (event.pointerType !== "mouse") setPointerMonth(null);
        }}
        onPointerLeave={() => {
          if (!dragging.current) setPointerMonth(null);
        }}
        onPointerCancel={() => {
          dragging.current = false;
          setPointerMonth(null);
        }}
      >
        {model.years.map((year) => (
          <div key={year.year} aria-hidden="true">
            {year.months.map((m) => (
              <span
                key={m.month}
                style={{ top: `${m.position * 100}%` }}
                className="absolute left-1/2 h-1 w-1 -translate-x-1/2 -translate-y-1/2 rounded-sm bg-[var(--line-2)]"
              />
            ))}
            <span
              style={{ top: `${year.start * 100}%` }}
              className="absolute left-1/2 -translate-x-1/2 bg-[var(--paper)] px-0.5 text-[11.5px] font-semibold leading-none text-[var(--ink-2)]"
            >
              {year.year}
            </span>
          </div>
        ))}
        <div
          role="slider"
          tabIndex={0}
          aria-label="Date"
          aria-orientation="vertical"
          aria-valuemin={0}
          aria-valuemax={model.months.length - 1}
          aria-valuenow={index}
          aria-valuetext={
            current ? label(current) : label(model.months[0]?.month ?? "")
          }
          onKeyDown={onKeyDown}
          className="absolute inset-0 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        />
        {markerPosition !== null && pointerMonth === null ? (
          <span
            aria-hidden="true"
            style={{ top: `${markerPosition * 100}%` }}
            className="pointer-events-none absolute right-0 h-[3px] w-[18px] -translate-y-1/2 rounded-sm bg-[var(--coral)] motion-safe:transition-[top] motion-safe:duration-150"
          />
        ) : null}
        {pointerMonth !== null ? (
          <span
            aria-hidden="true"
            style={{ top: pointerY }}
            className="pointer-events-none absolute right-0 flex -translate-y-1/2 items-center gap-2"
            data-testid="scrubber-bubble"
          >
            <span className="whitespace-nowrap rounded-[10px] bg-[var(--ink)] px-2.5 py-1.5 text-[12.5px] font-semibold text-[var(--paper)] shadow-[var(--shadow-float)]">
              {label(pointerMonth)}
              {/* How many photos it holds, so a month with two photos is not a surprise when the view lands among them. */}
              {pointerCount !== null ? <span className="ml-1 font-normal opacity-70">{`· ${pointerCount.toLocaleString()}`}</span> : null}
            </span>
            <span className="h-[3px] w-[18px] rounded-sm bg-[var(--coral)]" />
          </span>
        ) : null}
      </div>
    </nav>
  );
}
