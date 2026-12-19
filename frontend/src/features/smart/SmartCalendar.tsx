/**
 * @file SmartCalendar.tsx
 * @description The Calendar view of a smart folder: a month grid (Monday first) where each match sits on the day of the folder's sort date (the day an item was modified, created or taken), as small chips that open the item. It reads the pages the results hook has loaded and keeps loading them while the month has more to come.
 * Used by: the saved view.
 */
import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from '@/items/icons/lucide';
import type { SmartRow } from '@/api/smartApi';
import { useItemCommands } from '@/items/actions/useItemCommands';
import type { SmartSortBy } from '@/items/smartDoc';
import { monthGrid } from './boardCalendar';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MAX_PER_DAY = 3;

interface Props {
  rows: readonly SmartRow[];
  sortBy: SmartSortBy;
  hasMore: boolean;
  loading: boolean;
  onLoadMore: () => void;
  label: string;
}

export function SmartCalendar({ rows, sortBy, hasMore, loading, onLoadMore, label }: Props) {
  const commands = useItemCommands();
  const now = new Date();
  const [cursor, setCursor] = useState({ year: now.getFullYear(), month: now.getMonth() });
  const weeks = useMemo(() => monthGrid(rows, cursor.year, cursor.month, sortBy), [rows, cursor, sortBy]);
  const title = new Date(Date.UTC(cursor.year, cursor.month, 1)).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const today = now.toISOString().slice(0, 10);

  // The calendar needs every page for its month, not just the first.
  useEffect(() => {
    if (hasMore && !loading) onLoadMore();
  }, [hasMore, loading, onLoadMore]);

  const move = (by: number) => setCursor((c) => {
    const d = new Date(Date.UTC(c.year, c.month + by, 1));
    return { year: d.getUTCFullYear(), month: d.getUTCMonth() };
  });

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <button type="button" aria-label="Previous month" onClick={() => move(-1)} className="flex h-8 w-8 items-center justify-center rounded-full outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </button>
        <h2 aria-live="polite" className="min-w-[10rem] text-center text-[15px] font-semibold text-[var(--ink)]">
          {title}
        </h2>
        <button type="button" aria-label="Next month" onClick={() => move(1)} className="flex h-8 w-8 items-center justify-center rounded-full outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </button>
        <button type="button" onClick={() => setCursor({ year: now.getFullYear(), month: now.getMonth() })} className="ml-2 rounded-[var(--radius-tab)] border border-[var(--line-2)] px-2.5 py-1 text-sm font-medium text-[var(--ink)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
          Today
        </button>
      </div>
      <div role="grid" aria-label={`${label}, ${title}`} className="overflow-hidden rounded-[var(--radius-list)] border border-[var(--line)] bg-[var(--paper)]">
        <div role="row" className="grid grid-cols-7 border-b border-[var(--line)] bg-[var(--paper-2)]">
          {WEEKDAYS.map((d) => (
            <div key={d} role="columnheader" className="px-2 py-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">
              {d}
            </div>
          ))}
        </div>
        {weeks.map((week) => (
          <div key={week[0]?.day} role="row" className="grid grid-cols-7">
            {week.map((cell) => (
              <div key={cell.day} role="gridcell" data-testid="smart-day" aria-label={cell.day} className={`min-h-[96px] border-b border-r border-[var(--line)] p-1.5 last:border-r-0 ${cell.inMonth ? '' : 'bg-[var(--paper-2)]'}`}>
                <div className={`mb-1 text-xs tabular-nums ${cell.day === today ? 'inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--coral)] px-1 font-semibold text-[var(--color-button-primary-text)]' : cell.inMonth ? 'text-[var(--ink-2)]' : 'text-[var(--ink-3)]'}`}>{Number(cell.day.slice(8))}</div>
                <ul className="flex flex-col gap-1">
                  {cell.rows.slice(0, MAX_PER_DAY).map((row) => {
                    const text = row.item.name.replace(/\.[a-z]+$/i, '');
                    return (
                      <li key={row.item.id}>
                        <button
                          type="button"
                          onClick={() => commands.open(row.item)}
                          className="w-full truncate rounded-md bg-[var(--paper-3)] px-1.5 py-0.5 text-left text-xs text-[var(--ink)] outline-none hover:bg-[var(--active)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
                        >
                          {text}
                        </button>
                      </li>
                    );
                  })}
                  {cell.rows.length > MAX_PER_DAY ? <li className="px-1 text-xs text-[var(--ink-2)]">{cell.rows.length - MAX_PER_DAY} more</li> : null}
                </ul>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
