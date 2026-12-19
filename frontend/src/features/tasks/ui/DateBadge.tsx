/**
 * @file DateBadge.tsx
 * @description A task's due date as a small label with a calendar icon: "Today", "Tomorrow", a weekday for the coming week, else "Oct 9". Only an overdue date is in `--coral-ink` (coral means late); today's and the rest are quiet.
 * Ported from planneer@a73f6b2:frontend/src/components/ui/DateBadge.tsx
 *
 * A task that needs attention now (late or due today) has its date in coral ink.
 * Used by: the task rows, the board cards, the task embed.
 */
import dayjs from 'dayjs';
import { Calendar } from '@/items/icons/lucide';
import { formatMinutes } from '@/lib/taskTime';
import { dueLabel } from '@/lib/dueLabel';
import { LineCopy } from './glyphCopies';

interface DateBadgeProps {
  date: string | null | undefined;
  /** Time of day on the date, in minutes after midnight: "Today 10:00". */
  time?: number | undefined;
  /** A completed task is never shown as late. */
  completed?: boolean;
  className?: string;
}

export function DateBadge({ date, time, completed = false, className = '' }: DateBadgeProps) {
  if (!date) return null;
  const diff = dayjs(date).startOf('day').diff(dayjs().startOf('day'), 'day');
  const attention = !completed && diff < 0;
  return (
    <span data-testid="due-badge" className={`inline-flex items-center gap-1 text-[12.5px] ${attention ? 'font-medium text-[var(--coral-ink)]' : 'text-[var(--ink-2)]'} ${className}`}>
      {/* The icon takes the badge's color; one shared copy per color (rows repeat it, see glyphCopies). */}
      <LineCopy name="calendar" color={attention ? 'var(--coral-ink)' : 'var(--ink-2)'} className="h-[13px] w-[13px]">
        <Calendar className="h-[13px] w-[13px]" aria-hidden="true" />
      </LineCopy>
      <span>{time === undefined ? dueLabel(date) : `${dueLabel(date)} ${formatMinutes(time)}`}</span>
    </span>
  );
}
