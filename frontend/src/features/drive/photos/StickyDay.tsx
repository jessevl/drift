/**
 * @file StickyDay.tsx
 * @description The day header that stays under the bar while its day scrolls (Days zoom). On a wide screen it is the day header itself, with its select-day circle; below `md`, where there is no date scrubber, it is a button that opens a sheet of months to jump to.
 *
 * Used by: PhotosView.
 */
import { useEffect, useRef, useState } from "react";
import { useBarPin } from "./useBarPin";
import { ChevronDown } from "@/items/icons/lucide";
import type { MediaMonth } from "@/api/mediaApi";
import { DayHeader } from "./DayHeader";
import { monthLabel } from "./photoFacts";
import type { TimelineRow } from "./rowsModel";

type DayRow = Extract<TimelineRow, { kind: "day" }>;

interface StickyDayProps {
  row: DayRow;
  selected: ReadonlySet<string>;
  selecting: boolean;
  onToggleDay: (ids: readonly string[]) => void;
  months: readonly MediaMonth[];
  onJumpMonth: (month: string) => void;
  /** The place line of the day, or "". */
  place?: string;
}

function useWide(): boolean {
  const query = "(min-width: 768px)";
  const [wide, setWide] = useState(() =>
    typeof matchMedia === "function" ? matchMedia(query).matches : true,
  );
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const list = matchMedia(query);
    const update = () => setWide(list.matches);
    list.addEventListener("change", update);
    return () => list.removeEventListener("change", update);
  }, []);
  return wide;
}

export function StickyDay({
  row,
  selected,
  selecting,
  onToggleDay,
  months,
  onJumpMonth,
  place = "",
}: StickyDayProps) {
  const wide = useWide();
  const pinned = useRef<HTMLDivElement>(null);
  useBarPin(pinned);
  const [open, setOpen] = useState(false);
  const count = row.ids.filter((id) => selected.has(id)).length;
  const selection =
    count === 0 ? "none" : count === row.ids.length ? "all" : "some";

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div
      ref={pinned}
      data-testid="photos-sticky-day"
      className="float-bar absolute inset-x-0 top-[var(--stage-top)] z-[5] border-b border-[var(--line)] bg-[var(--bar)] px-6 py-1 backdrop-blur-xl backdrop-saturate-150 max-md:px-3 md:pr-[88px]"
    >
      {wide ? (
        <DayHeader
          label={row.label}
          place={place}
          count={row.count}
          selection={selection}
          selecting={selecting}
          onToggle={() => onToggleDay(row.ids)}
        />
      ) : (
        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(true)}
          className="flex h-[30px] w-full items-center gap-2 border-0 bg-transparent p-0 text-left outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        >
          <span className="truncate text-[15px] font-semibold text-[var(--ink)]">
            {row.label}
          </span>
          <ChevronDown
            className="h-4 w-4 flex-shrink-0 text-[var(--ink-2)]"
            aria-hidden="true"
          />
          <span className="ml-auto flex-shrink-0 text-[12.5px] text-[var(--ink-2)]">
            {row.count}
          </span>
        </button>
      )}
      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-end bg-[var(--scrim)]"
          onClick={() => setOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Jump to month"
            onClick={(event) => event.stopPropagation()}
            className="max-h-[60vh] w-full overflow-y-auto rounded-t-[var(--radius-card)] bg-[var(--paper)] p-3 shadow-[var(--shadow-float)]"
          >
            <ul className="m-0 list-none p-0">
              {months.map((m) => (
                <li key={m.month}>
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onJumpMonth(m.month);
                    }}
                    className="flex h-11 w-full items-center justify-between rounded-xl border-0 bg-transparent px-3 text-left text-[15px] text-[var(--ink)] hover:bg-[var(--hover)]"
                  >
                    <span>{monthLabel(m.month)}</span>
                    <span className="text-[13px] text-[var(--ink-2)]">
                      {m.count.toLocaleString()}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}
    </div>
  );
}
