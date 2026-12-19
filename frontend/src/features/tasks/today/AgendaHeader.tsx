/**
 * @file AgendaHeader.tsx
 * @description The title block of Today: the date as the heading (the docked bar and the pane already say "Today"), one line with what is left (`todayLine`: "28 to go · about 8h of work"), and a ring of what is done of the day on the right ("6/34"). On a phone it is all one line, with a small ring and its numbers beside it. Overdue tasks are not counted here: they have their own "from earlier" row at the top of the list.
 *
 * The ring counts what is due today and what was finished today (`todayCounts`). "Work" adds the lengths of the open tasks; a day whose tasks have no length leaves it out.
 * Used by: the tasks landing (Today).
 */
import dayjs from 'dayjs';
import { useIsMobile } from '@frameer/shell/useShellMode';
import { todayLine } from './agendaLayout';
import { ProgressRing } from '../ui/ProgressRing';

interface AgendaHeaderProps {
  /** Tasks done today, open tasks due today, and open tasks from before (`todayCounts`). */
  counts: { done: number; left: number; overdue: number };
  /** Minutes of planned work still open today (0 when no task has a length). */
  workLeft: number;
}

export function AgendaHeader({ counts, workLeft }: AgendaHeaderProps) {
  const phone = useIsMobile();
  const total = counts.done + counts.left;
  const line = todayLine(counts.left, counts.done, workLeft);
  const title = `${counts.done} of ${total} done today`;
  if (phone) {
    // A phone: one 28 px line (so the day's first task stays in the top third), the ring small with its numbers beside it.
    return (
      <header className="flex h-7 items-center gap-2">
        <h1 data-testid="agenda-date" className="m-0 flex-none text-[17px] font-bold leading-7 tracking-[-0.02em] text-[var(--ink)]">
          <span className="sr-only">Today, </span>
          {dayjs().format('ddd D MMM')}
        </h1>
        {line ? (
          <p data-testid="agenda-subline" className="m-0 min-w-0 flex-1 truncate text-[13.5px] text-[var(--ink-2)]">
            {line}
          </p>
        ) : (
          <span className="flex-1" />
        )}
        {total > 0 ? (
          <span className="flex flex-none items-center gap-1.5 text-[13px] font-medium tabular-nums text-[var(--ink-2)]" title={title}>
            <ProgressRing done={counts.done} total={total} size={20} stroke={2.5} />
            {`${counts.done}/${total}`}
          </span>
        ) : null}
      </header>
    );
  }
  return (
    <header className="flex items-center gap-3">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <h1 data-testid="agenda-date" className="m-0 text-[28px] font-bold leading-9 tracking-[-0.025em] text-[var(--ink)]">
          <span className="sr-only">Today, </span>
          {dayjs().format('dddd D MMMM')}
        </h1>
        {line ? (
          <p data-testid="agenda-subline" className="m-0 text-[13.5px] text-[var(--ink-2)]">
            {line}
          </p>
        ) : null}
      </div>
      {total > 0 ? <ProgressRing done={counts.done} total={total} size={48} stroke={4} label={`${counts.done}/${total}`} title={title} /> : null}
    </header>
  );
}
