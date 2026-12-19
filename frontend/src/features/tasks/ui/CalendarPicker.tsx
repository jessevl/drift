/**
 * @file CalendarPicker.tsx
 * @description A month calendar for choosing a due date: quick buttons for Today, Tomorrow, the weekend and next Monday, month navigation, today and the chosen day marked, and a Clear button when a date is set.
 * Ported from planneer@a73f6b2:frontend/src/components/common/CalendarPicker.tsx
 *
 * It draws the grid only; the caller provides the popover or sheet around it. The chosen day uses the coral selection
 * style; today has a ring.
 * Used by: the due-date property of the task form and detail pane.
 */
import { useMemo, useState } from 'react';
import dayjs from 'dayjs';
import { ChevronLeft, ChevronRight } from '@/items/icons/lucide';

interface CalendarPickerProps {
  /** The chosen day, `YYYY-MM-DD`. */
  value?: string | null;
  onChange: (iso: string) => void;
  onClear?: () => void;
}

const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

export function CalendarPicker({ value, onChange, onClear }: CalendarPickerProps) {
  const [month, setMonth] = useState(() => (value ? dayjs(value) : dayjs()).startOf('month'));

  const cells = useMemo(() => {
    const firstCell = month.startOf('month').subtract(month.startOf('month').day(), 'day');
    return Array.from({ length: 42 }, (_, i) => {
      const day = firstCell.add(i, 'day');
      return { iso: day.format('YYYY-MM-DD'), day: day.date(), inMonth: day.month() === month.month(), today: day.isSame(dayjs(), 'day') };
    });
  }, [month]);

  const quick = useMemo(() => {
    const today = dayjs();
    const untilSaturday = (6 - today.day() + 7) % 7 || 7;
    return [
      { label: 'Today', date: today },
      { label: 'Tomorrow', date: today.add(1, 'day') },
      { label: 'Weekend', date: today.add(untilSaturday, 'day') },
      { label: 'Next week', date: today.add(((8 - today.day()) % 7) || 7, 'day') },
    ];
  }, []);

  return (
    <div className="w-[248px] p-2">
      <div className="mb-2 grid grid-cols-2 gap-1.5">
        {quick.map(({ label, date }) => {
          const iso = date.format('YYYY-MM-DD');
          return (
            <button
              key={label}
              type="button"
              onClick={() => onChange(iso)}
              className={`h-8 rounded-[var(--radius-tree)] text-xs font-medium focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none ${
                value === iso ? 'bg-[var(--coral-soft)] text-[var(--coral-ink)] shadow-[inset_0_0_0_1px_var(--coral-line)]' : 'bg-[var(--paper-3)] text-[var(--ink)] hover:bg-[var(--active)]'
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>

      <div className="mb-1 flex items-center justify-between px-1">
        <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]" aria-live="polite">
          {month.format('MMMM YYYY')}
        </span>
        <span className="flex items-center gap-0.5">
          <button type="button" aria-label="Previous month" onClick={() => setMonth((m) => m.subtract(1, 'month'))} className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--ink-2)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
            <ChevronLeft className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
          </button>
          <button type="button" aria-label="Go to the current month" onClick={() => setMonth(dayjs().startOf('month'))} className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--ink-2)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
            <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
          </button>
          <button type="button" aria-label="Next month" onClick={() => setMonth((m) => m.add(1, 'month'))} className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--ink-2)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
            <ChevronRight className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
          </button>
        </span>
      </div>

      <div className="mb-0.5 grid grid-cols-7 text-center text-[10px] font-semibold uppercase text-[var(--ink-2)]" aria-hidden="true">
        {WEEKDAYS.map((d, i) => (
          <div key={i} className="py-0.5">
            {d}
          </div>
        ))}
      </div>
      <div role="grid" aria-label={month.format('MMMM YYYY')} className="grid grid-cols-7 gap-0.5">
        {cells.map((cell) => (
          <button
            key={cell.iso}
            type="button"
            role="gridcell"
            aria-selected={value === cell.iso}
            aria-label={dayjs(cell.iso).format('dddd D MMMM')}
            onClick={() => onChange(cell.iso)}
            className={`aspect-square rounded-lg text-xs font-medium focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none ${
              value === cell.iso
                ? 'bg-[var(--coral-strong)] text-white'
                : cell.today
                  ? 'text-[var(--ink)] shadow-[inset_0_0_0_1px_var(--line-2)] hover:bg-[var(--hover)]'
                  : 'hover:bg-[var(--hover)]'
            } ${cell.inMonth || value === cell.iso ? (value === cell.iso ? '' : 'text-[var(--ink)]') : 'text-[var(--ink-3)]'}`}
          >
            {cell.day}
          </button>
        ))}
      </div>

      {onClear && value ? (
        <button type="button" onClick={onClear} className="mt-2 h-8 w-full rounded-[var(--radius-tree)] text-xs font-medium text-[var(--coral-ink)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none">
          Clear date
        </button>
      ) : null}
    </div>
  );
}
