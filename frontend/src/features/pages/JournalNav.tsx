/**
 * @file JournalNav.tsx
 * @description The arrows above a journal entry's title: the day before and the day after (the nearest entries that exist), and "Today" when the entry is not today's. Nothing is drawn for an ordinary page.
 * Used by: PageBody.
 */
import dayjs from 'dayjs';
import { useMemo } from 'react';
import { requestBodyFocus } from '@/editor/focusBodyEvent';
import { ChevronLeft, ChevronRight } from '@/items/icons/lucide';
import { hrefOf } from '@/items/hrefs';
import type { Item } from '@/items/types';
import { useItemsStore } from '@/stores/itemsStore';
import { AppLink } from '@frameer/shell/AppLink';
import { journalNameOf } from './journal';
import { journalNeighbours } from './journalNav';

const LINK = 'flex h-8 items-center gap-1 rounded-full px-2.5 text-[13px] text-[var(--ink-2)] outline-none hover:bg-[var(--hover)] hover:text-[var(--ink)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]';
const OFF = 'flex h-8 items-center gap-1 rounded-full px-2.5 text-[13px] text-[var(--ink-3)] opacity-60';

export function JournalNav({ item }: { item: Item }) {
  const byId = useItemsStore((s) => s.byId);
  const neighbours = useMemo(() => journalNeighbours(item, byId), [item, byId]);
  if (!neighbours) return null;
  const label = (day: string) => dayjs(day).format('ddd D MMM');
  const today = journalNameOf();
  const todayEntry = neighbours.day === today ? null : Object.values(byId).find((candidate) => !candidate.deleted && candidate.name === `${today}.dpage` && candidate.parent === item.parent);
  return (
    <nav aria-label="Journal days" className="flex items-center gap-1 pt-4">
      {neighbours.previous ? (
        <AppLink onClick={() => requestBodyFocus(neighbours.previous?.id ?? '')} href={hrefOf(neighbours.previous)} aria-label={`Previous entry, ${label(neighbours.previous.name.slice(0, 10))}`} className={LINK}>
          <ChevronLeft size={16} aria-hidden="true" />
          {label(neighbours.previous.name.slice(0, 10))}
        </AppLink>
      ) : (
        <span className={OFF}>
          <ChevronLeft size={16} aria-hidden="true" />
          No earlier entry
        </span>
      )}
      {neighbours.next ? (
        <AppLink onClick={() => requestBodyFocus(neighbours.next?.id ?? '')} href={hrefOf(neighbours.next)} aria-label={`Next entry, ${label(neighbours.next.name.slice(0, 10))}`} className={LINK}>
          {label(neighbours.next.name.slice(0, 10))}
          <ChevronRight size={16} aria-hidden="true" />
        </AppLink>
      ) : null}
      {todayEntry ? (
        <AppLink onClick={() => requestBodyFocus(todayEntry.id)} href={hrefOf(todayEntry)} className={`${LINK} ml-auto`}>
          Today
        </AppLink>
      ) : null}
    </nav>
  );
}
