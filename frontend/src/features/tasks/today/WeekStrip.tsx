/**
 * @file WeekStrip.tsx
 * @description The heading of the Today and Upcoming landings: the weekday and date in large type, and to its right the week as seven day buttons, each with a row of dots for how many tasks are due that day. Today is solid coral, past days are grey, days ahead have a hairline border and coral dots. Choosing a day reports it: on Today any other day opens Upcoming at that day; on Upcoming the list scrolls to it, and the day the list is scrolled to is the selected one.
 *
 * The dots are drawn, not announced: every button carries the count in its label.
 * Used by: the tasks landing (Today, Upcoming).
 */
import { memo } from 'react';
import dayjs from 'dayjs';
import type { WeekDay } from './weekLoad';

interface WeekStripProps {
  days: readonly WeekDay[];
  todayISO: string;
  /** The day the list is at (Upcoming), or null. */
  selected: string | null;
  onSelect: (iso: string) => void;
}

const BUTTON = 'flex h-[66px] w-[50px] flex-shrink-0 flex-col items-center justify-center gap-0.5 rounded-[16px] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-1 focus-visible:outline-none';

const TONE = {
  today: { button: 'bg-[var(--color-button-primary-bg)] text-[var(--color-button-primary-text)] shadow-[0_8px_18px_-8px_var(--coral)]', dot: 'bg-[var(--color-button-primary-text)]' },
  past: { button: 'text-[var(--ink-2)] hover:bg-[var(--hover)]', dot: 'bg-[var(--line-2)]' },
  future: { button: 'border border-[var(--line)] text-[var(--ink)] hover:bg-[var(--hover)]', dot: 'bg-[var(--coral)]' },
} as const;

export const WeekStrip = memo(function WeekStrip({ days, todayISO, selected, onSelect }: WeekStripProps) {
  // The big heading names the day the list is at (Upcoming, after a click or [ and ]); on Today it is today.
  const heading = dayjs(selected ?? todayISO);
  return (
    <div data-testid="week-strip" className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div aria-hidden="true">
        <p className="text-[38px] font-bold leading-[42px] tracking-[-0.02em] text-[var(--ink)]">{heading.format('dddd')}</p>
        <p className="text-[15px] text-[var(--ink-2)]">{heading.format('D MMMM')}</p>
      </div>
      <div role="group" aria-label="This week" className="flex gap-1.5">
        {days.map((day) => {
          const tone = TONE[day.kind];
          const chosen = selected === day.iso;
          return (
            <button
              key={day.iso}
              type="button"
              aria-pressed={chosen}
              aria-label={`${dayjs(day.iso).format('dddd D MMMM')}, ${day.load} due`}
              onClick={() => onSelect(day.iso)}
              className={`${BUTTON} ${tone.button} ${chosen ? 'ring-2 ring-[var(--coral-line)]' : ''}`}
            >
              <span className={`text-[11px] font-semibold uppercase tracking-[0.06em]`}>{day.dow}</span>
              <span className="text-[17px] font-[650] tabular-nums">{day.date}</span>
              <span className="flex h-1 items-center gap-[3px]" aria-hidden="true">
                {Array.from({ length: day.dots }, (_, i) => (
                  <span key={i} className={`h-1 w-1 rounded-full ${tone.dot}`} />
                ))}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
});
