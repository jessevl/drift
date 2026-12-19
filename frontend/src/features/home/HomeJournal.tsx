/**
 * @file HomeJournal.tsx
 * @description Home's Journal pill, beside What's new under the greeting: a row of the last seven days (a square filled for each day with an entry), the streak ("5-day streak") and "Write today's page", which opens (or makes) today's journal page.
 *
 * The days come from the pages named `YYYY-MM-DD` in the Journal folder; the rhythm math is shared with the Pages home (`items/streak`).
 * Used by: the Home screen.
 */
import dayjs from 'dayjs';
import { AppLink } from '@frameer/shell/AppLink';
import { requestBodyFocus } from '@/editor/focusBodyEvent';
import { itemHref } from '@/items/hrefs';
import { useTodaysEntry } from '@/items/todaysEntry';
import { entryStrip, streakOf } from '@/items/streak';
import { getTodayISO } from '@/lib/dateUtils';
import { useJournalDays } from './journalDays';

const STRIP_DAYS = 7;

export function HomeJournal() {
  const today = getTodayISO();
  const days = useJournalDays();
  const strip = entryStrip(days, today, STRIP_DAYS);
  const streak = streakOf(days, today);
  const written = days.has(today);
  // Today's page, when this device has it, opens directly (with the caret in it); otherwise the route finds or makes it.
  const entry = useTodaysEntry(today);

  return (
    <section aria-label="Journal" data-testid="home-journal" className="flex w-fit max-w-full items-center gap-2.5 h-9 rounded-full border border-[var(--line)] bg-[var(--paper-2)] pl-3 pr-3.5 text-[12.5px]">
      <h2 className="font-medium text-[var(--ink)]">Journal</h2>
      <ol aria-label="The last seven days" className="m-0 flex list-none gap-[3px] p-0">
        {strip.map((filled, index) => {
          const day = dayjs(today).subtract(STRIP_DAYS - 1 - index, 'day');
          return (
            <li
              key={day.format('YYYY-MM-DD')}
              aria-label={`${day.format('dddd D MMMM')}: ${filled ? 'entry written' : 'no entry'}`}
              data-filled={filled}
              className={`h-2.5 w-2.5 rounded-[3px] ${filled ? 'bg-[var(--coral)]' : 'bg-[var(--paper-3)]'}`}
            />
          );
        })}
      </ol>
      <span className="flex-none text-[var(--ink-2)]">{streak > 0 ? `${streak}-day streak` : 'No streak yet'}</span>
      <AppLink href={entry ? itemHref(entry.id) : '/pages/today'} onClick={() => entry && requestBodyFocus(entry.id)} className="flex-none rounded text-[var(--coral-ink)] outline-none hover:underline focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
        {written ? 'Open today’s page' : 'Write today’s page'}
      </AppLink>
    </section>
  );
}
