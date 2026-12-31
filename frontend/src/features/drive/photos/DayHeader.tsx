/**
 * @file DayHeader.tsx
 * @description A day's header in the Days zoom: a select-the-day circle, the day ("Saturday 12 October"), the place line when the day's geotagged photos have a name ("Lisbon, Portugal"), and the count of photos and videos. The same component is the sticky copy that stays under the bar while its day scrolls. On a phone the circle shows only while selecting: a long press on a photo starts that.
 *
 * Used by: PhotosView.
 */
import { Check, Minus } from "@/items/icons/lucide";

export type DaySelection = "none" | "some" | "all";

interface DayHeaderProps {
  label: string;
  /** Where the day's photos were taken, or "" for none. */
  place?: string;
  count: string;
  selection: DaySelection;
  onToggle: () => void;
  /** Hides the circle until hover or focus unless something is selected (the board shows it always; here it stays quiet). */
  selecting: boolean;
  /** The header of a day that shares its row with others: tighter, and the date is never cut (the row is packed only when every day has room for it). */
  compact?: boolean;
}

export function DayHeader({
  label,
  place = "",
  count,
  selection,
  onToggle,
  selecting,
  compact = false,
}: DayHeaderProps) {
  const on = selection !== "none";
  return (
    <div
      className={`group flex h-[30px] items-center ${compact ? "gap-1.5" : "gap-2.5"}`}
      data-testid="photos-day"
    >
      <button
        type="button"
        aria-label={`Select ${label}`}
        aria-pressed={
          selection === "all" ? true : selection === "some" ? "mixed" : false
        }
        onClick={onToggle}
        className={`group/circle relative -mx-3 -my-[7px] flex h-11 w-11 flex-shrink-0 items-center justify-center bg-transparent p-0 text-white outline-none md:m-0 md:h-5 md:w-5 ${on || selecting ? "" : "max-md:hidden"}`}
      >
        <span
          className={`flex h-5 w-5 items-center justify-center rounded-full border-[1.8px] transition-opacity motion-reduce:transition-none group-focus-visible/circle:opacity-100 group-focus-visible/circle:ring-2 group-focus-visible/circle:ring-[var(--coral-line)] ${
            on
              ? "border-[var(--coral)] bg-[var(--coral)] opacity-100"
              : "border-[var(--line-2)] bg-[var(--paper)]"
          } ${on || selecting ? "opacity-100" : "opacity-70 group-hover:opacity-100"}`}
        >
          {selection === "all" ? (
            <Check className="h-[13px] w-[13px]" strokeWidth={3} aria-hidden="true" />
          ) : selection === "some" ? (
            <Minus className="h-[13px] w-[13px]" strokeWidth={3} aria-hidden="true" />
          ) : null}
        </span>
      </button>
      <h2 className="m-0 flex-none whitespace-nowrap text-[15px] font-semibold text-[var(--ink)]">
        {label}
      </h2>
      {place ? (
        <span
          data-testid="day-place"
          className="min-w-0 truncate text-[13px] text-[var(--ink-2)]"
        >
          {place}
        </span>
      ) : null}
      <span className="ml-auto flex-shrink-0 text-[12.5px] text-[var(--ink-2)]">
        {count}
      </span>
    </div>
  );
}
