/**
 * @file PhoneSchedule.tsx
 * @description Today's schedule on a phone, as a short list instead of an hour grid (a 390 px grid split overlapping blocks into columns too narrow to read): the timed tasks that are over fold into "N earlier", the running one is highlighted ("Now · until 15:00"), the next two follow with their start, and the rest fold into "N more later". Each row has its tick and opens the task's sheet; a time is set in the sheet.
 * Used by: the Agenda view (phone).
 */
import { useState } from 'react';
import type { Item } from '@/items/types';
import { shownName } from '@/items/registry';
import { ChevronDown } from '@/items/icons/lucide';
import { formatMinutes } from '@/lib/taskTime';
import { TaskCheckbox } from '../ui/TaskCheckbox';
import type { TimedTask } from './agendaLayout';
import { useNow } from './useNow';

const NEXT_SHOWN = 2;

interface PhoneScheduleProps {
  timed: readonly TimedTask[];
  lists: ReadonlyMap<string, Item>;
  onOpen: (id: string) => void;
  onToggle: (id: string) => void;
}

function FoldRow({ label, open, onClick }: { label: string; open: boolean; onClick: () => void }) {
  return (
    <li>
      <button type="button" aria-expanded={open} onClick={onClick} className="flex h-10 w-full items-center gap-2 px-3.5 text-left text-[13px] text-[var(--ink-2)] outline-none hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)]">
        <span className="flex-1">{label}</span>
        <ChevronDown className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} strokeWidth={1.8} aria-hidden="true" />
      </button>
    </li>
  );
}

function Row({ item, running, list, onOpen, onToggle }: { item: TimedTask; running: boolean; list: Item | undefined; onOpen: (id: string) => void; onToggle: (id: string) => void }) {
  const { task } = item;
  return (
    <li data-testid="schedule-row" className={`flex min-h-11 items-center gap-3 px-3.5 py-1.5 ${running ? 'bg-[var(--coral-soft)]' : ''}`}>
      <TaskCheckbox completed={task.completed} priority={task.priority} onChange={() => onToggle(task.id)} label={task.completed ? `Mark “${task.title}” not done` : `Complete “${task.title}”`} />
      <span className={`w-11 flex-none font-mono text-[12.5px] tabular-nums ${running ? 'font-semibold text-[var(--coral-ink)]' : 'text-[var(--ink-2)]'}`}>{running ? 'Now' : formatMinutes(item.start)}</span>
      <button type="button" onClick={() => onOpen(task.id)} className="flex min-w-0 flex-1 flex-col rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]">
        <span className={`truncate text-sm leading-5 ${task.completed ? 'text-[var(--ink-3)] line-through' : 'text-[var(--ink)]'}`}>{task.title}</span>
        {running ? (
          <span className="truncate text-xs leading-[18px] text-[var(--ink-2)]">
            until {formatMinutes(item.start + item.duration)}
            {list ? ` · ${shownName(list.name, list.type)}` : ''}
          </span>
        ) : null}
      </button>
    </li>
  );
}

export function PhoneSchedule({ timed, lists, onOpen, onToggle }: PhoneScheduleProps) {
  const now = useNow();
  const [earlierOpen, setEarlierOpen] = useState(false);
  const [laterOpen, setLaterOpen] = useState(false);
  if (timed.length === 0) return null;
  const earlier = timed.filter((t) => t.start + t.duration <= now || (t.task.completed && t.start <= now));
  const rest = timed.filter((t) => !earlier.includes(t));
  const shown = laterOpen ? rest : rest.slice(0, NEXT_SHOWN + rest.filter((t) => t.start <= now).length);
  const later = rest.length - shown.length;
  return (
    <section aria-label="Schedule" className="flex flex-col gap-2">
      <h2 className="m-0 text-[13px] font-semibold text-[var(--ink-2)]">Schedule</h2>
      <ul className="m-0 list-none divide-y divide-[var(--line)] overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-0">
        {earlier.length > 0 ? <FoldRow label={`${earlier.length} earlier`} open={earlierOpen} onClick={() => setEarlierOpen((o) => !o)} /> : null}
        {earlierOpen ? earlier.map((item) => <Row key={item.task.id} item={item} running={false} list={lists.get(item.task.list)} onOpen={onOpen} onToggle={onToggle} />) : null}
        {shown.map((item) => (
          <Row key={item.task.id} item={item} running={item.start <= now} list={lists.get(item.task.list)} onOpen={onOpen} onToggle={onToggle} />
        ))}
        {later > 0 || laterOpen ? <FoldRow label={laterOpen ? 'Show fewer' : `${later} more later`} open={laterOpen} onClick={() => setLaterOpen((o) => !o)} /> : null}
      </ul>
    </section>
  );
}
