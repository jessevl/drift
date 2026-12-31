/**
 * @file StickyDay.tsx
 * @description The day header that stays under the docked bar while its day scrolls (Days zoom): the day header itself, with its select-day circle. A phone has PhotosPhoneBar instead.
 *
 * Used by: PhotosView.
 */
import { DayHeader } from "./DayHeader";
import type { TimelineRow } from "./rowsModel";

type DayRow = Extract<TimelineRow, { kind: "day" }>;

interface StickyDayProps {
  row: DayRow;
  selected: ReadonlySet<string>;
  selecting: boolean;
  onToggleDay: (ids: readonly string[]) => void;
  /** The place line of the day, or "". */
  place?: string;
}

export function StickyDay({ row, selected, selecting, onToggleDay, place = "" }: StickyDayProps) {
  const count = row.ids.filter((id) => selected.has(id)).length;
  const selection = count === 0 ? "none" : count === row.ids.length ? "all" : "some";
  return (
    <div
      data-testid="photos-sticky-day"
      className="float-bar absolute inset-x-0 top-[var(--stage-top)] z-[5] border-b border-[var(--line)] bg-[var(--bar)] py-1 pl-6 pr-[88px] backdrop-blur-xl backdrop-saturate-150"
    >
      <DayHeader label={row.label} place={place} count={row.count} selection={selection} selecting={selecting} onToggle={() => onToggleDay(row.ids)} />
    </div>
  );
}
