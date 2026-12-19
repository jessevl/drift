/**
 * @file WeekLine.tsx
 * @description The quiet line under Upcoming's week strip: "This week: 12 done · 2 slipped", a "Reschedule slipped" button (selects them all and opens the bulk Due picker) (the Logbook is in the Tasks pane; the link here wrapped onto a line of its own on a phone). It says nothing on a week that has neither. On a touch screen the button is 44 px tall; the pill keeps its size inside.
 * Used by: the tasks landing (Upcoming).
 */

export function WeekLine({ done, slipped, onReschedule }: { done: number; slipped: number; onReschedule?: ((anchor: HTMLElement) => void) | undefined }) {
  if (done === 0 && slipped === 0) return null;
  return (
    <p data-testid="week-line" className="flex flex-wrap items-center gap-x-1.5 text-[13px] text-[var(--ink-2)]">
      <span>
        This week: <span className="tabular-nums">{done}</span> done · <span className="tabular-nums">{slipped}</span> slipped
      </span>
      {slipped > 0 && onReschedule ? (
        <button
          type="button"
          data-testid="reschedule-slipped"
          onClick={(event) => onReschedule(event.currentTarget)}
          className="group/hit flex items-center outline-none [@media(pointer:coarse)]:h-11"
        >
          <span className="rounded-full border border-[var(--line-2)] px-2.5 py-0.5 text-[12.5px] font-semibold text-[var(--ink)] group-hover/hit:bg-[var(--hover)] group-focus-visible/hit:ring-2 group-focus-visible/hit:ring-[var(--focus-ring)]">Reschedule slipped</span>
        </button>
      ) : null}
    </p>
  );
}
