/**
 * @file boardCalendar.ts
 * @description The pure parts of the Board and Calendar views of a smart folder: the columns of the board (by kind, folder or day) and the month grid of the calendar with each item on the day of the folder's sort date (its modified, created or taken date).
 * Used by: SmartBoard and SmartCalendar.
 */
import type { SmartRow } from '@/api/smartApi';
import type { SmartGroupBy, SmartSortBy } from '@/items/smartDoc';
import { groupRows, type GroupingContext } from './grouping';

export interface BoardColumn {
  key: string;
  label: string;
  rows: SmartRow[];
}

/** The grouping a board uses: the folder's own, or the kind when it has none. */
function boardGrouping(groupBy: SmartGroupBy): SmartGroupBy {
  return groupBy === 'none' || groupBy === 'due' ? 'kind' : groupBy;
}

/** The board's columns. */
export function boardColumns(rows: readonly SmartRow[], groupBy: SmartGroupBy, ctx: GroupingContext): BoardColumn[] {
  const by = boardGrouping(groupBy);
  const columns: BoardColumn[] = [];
  let current: BoardColumn | null = null;
  for (const entry of groupRows(rows, by, ctx)) {
    if (entry.type === 'head') {
      current = { key: entry.key, label: entry.label, rows: [] };
      columns.push(current);
    } else current?.rows.push(entry.row);
  }
  return columns;
}

// ---------------------------------------------------------------- calendar

export interface CalendarDay {
  /** `YYYY-MM-DD`. */
  day: string;
  inMonth: boolean;
  rows: SmartRow[];
}

/** The date a row sits on in the calendar, by the folder's sort field (modified unless it sorts by created or taken). */
export function calendarDay(row: SmartRow, sortBy: SmartSortBy): string {
  if (sortBy === 'created') return row.item.created.slice(0, 10);
  if (sortBy === 'taken') return (row.item.takenLocal || row.item.takenAt || row.item.updated).slice(0, 10);
  return row.item.updated.slice(0, 10);
}

/** The weeks of a month (Monday first), six rows of seven days at most, each day with the rows that sit on it. */
export function monthGrid(rows: readonly SmartRow[], year: number, month: number, sortBy: SmartSortBy): CalendarDay[][] {
  const byDay = new Map<string, SmartRow[]>();
  for (const row of rows) {
    const day = calendarDay(row, sortBy);
    if (day) byDay.set(day, [...(byDay.get(day) ?? []), row]);
  }
  const first = new Date(Date.UTC(year, month, 1));
  const lead = (first.getUTCDay() + 6) % 7;
  const start = new Date(Date.UTC(year, month, 1 - lead));
  const weeks: CalendarDay[][] = [];
  for (let w = 0; w < 6; w++) {
    const week: CalendarDay[] = [];
    for (let d = 0; d < 7; d++) {
      const date = new Date(start.getTime() + (w * 7 + d) * 86_400_000);
      const day = date.toISOString().slice(0, 10);
      week.push({ day, inMonth: date.getUTCMonth() === month, rows: byDay.get(day) ?? [] });
    }
    if (w >= 4 && !week.some((c) => c.inMonth)) break;
    weeks.push(week);
  }
  return weeks;
}
