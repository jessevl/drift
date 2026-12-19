/**
 * @file JournalCard.tsx
 * @description The Today card of the Pages home (coral: the streak is the journal's action): the date, whether today has an entry, the streak and the last entry, a strip of the past seven days (written, missed, today open) and the button that opens today's page.
 *
 * Used by: PagesLanding.
 */
import type { CSSProperties } from 'react';
import dayjs from 'dayjs';
import { Link } from '@tanstack/react-router';
import { requestBodyFocus } from '@/editor/focusBodyEvent';
import { useTodaysEntry } from '@/items/todaysEntry';
import { CalendarDays } from '@/items/icons/lucide';
import { lastEntryDay, streakOf, weekStrip, type StripDay } from '@/items/streak';

function Day({ day }: { day: StripDay }) {
  const label = `${dayjs(day.day).format('dddd D MMMM')}: ${day.state === 'written' ? 'entry written' : day.state === 'open' ? 'no entry yet' : 'no entry'}`;
  const style: CSSProperties =
    day.state === 'written'
      ? // The strong coral, made for text on a coral fill: the 12 px date reads at 4.7:1 (light) and 5:1 (dark); the plain coral gave 3:1.
        { background: 'var(--coral-strong)', color: 'var(--paper)' }
      : day.state === 'open'
        ? { border: '1.8px dashed var(--coral)', color: 'var(--coral-ink)' }
        : { background: 'var(--paper-3)', color: 'var(--ink-2)' };
  return (
    <li className="flex w-[34px] flex-col items-center gap-1.5" aria-label={label}>
      <span aria-hidden="true" className="text-[11px] font-semibold text-[var(--ink-2)]">
        {day.letter}
      </span>
      <span aria-hidden="true" style={style} className="box-border flex h-[30px] w-[30px] items-center justify-center rounded-full text-xs font-semibold">
        {day.date}
      </span>
    </li>
  );
}

interface JournalCardProps {
  /** The days (`YYYY-MM-DD`) that have a journal page. */
  days: ReadonlySet<string>;
  /** The first words of the newest entry, if there is one. */
  lastExcerpt: string;
  /** Today as `YYYY-MM-DD`; the card never reads the clock itself. */
  today: string;
}

export function JournalCard({ days, lastExcerpt, today }: JournalCardProps) {
  const written = days.has(today);
  const entry = useTodaysEntry(today);
  const streak = streakOf(days, today);
  const last = lastEntryDay(days);
  const parts = [
    written ? 'Entry written today' : 'No entry yet today',
    streak > 0 ? `${streak}-day streak` : null,
    !written && last && lastExcerpt ? `last entry: “${lastExcerpt}”` : null,
  ].filter((part): part is string => part !== null);
  return (
    <section
      aria-label="Today’s journal"
      data-testid="journal-card"
      className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-[20px] border border-[var(--line)] px-5 py-4"
      style={{ background: 'linear-gradient(90deg, color-mix(in srgb, var(--coral-soft) 60%, transparent), color-mix(in srgb, var(--coral-soft) 100%, transparent))' }}
    >
      <span className="flex h-[52px] w-[52px] flex-none items-center justify-center rounded-[14px] bg-[var(--paper)] shadow-[0_0_0_1px_var(--line)]" style={{ color: 'var(--coral)' }}>
        <CalendarDays className="h-7 w-7" aria-hidden="true" />
      </span>
      <div className="flex min-w-[220px] flex-1 flex-col gap-0.5">
        <span className="text-[17px] font-semibold">{dayjs(today).format('dddd, D MMMM')}</span>
        <span className="line-clamp-2 text-[13.5px] text-[var(--ink-2)]">{parts.join(' · ')}</span>
      </div>
      <ol aria-label="The past seven days" className="m-0 flex list-none gap-1.5 p-0 max-sm:hidden">
        {weekStrip(days, today).map((day) => (
          <Day key={day.day} day={day} />
        ))}
      </ol>
      <Link
        {...(entry ? { to: '/i/$id', params: { id: entry.id } } : { to: '/pages/today' })}
        onClick={() => entry && requestBodyFocus(entry.id)}
        className="flex h-[38px] items-center rounded-full max-md:h-11 bg-[var(--paper)] px-4 text-sm font-semibold shadow-[var(--shadow-pill)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
      >
        {written ? 'Open today' : 'Write today'}
      </Link>
    </section>
  );
}
