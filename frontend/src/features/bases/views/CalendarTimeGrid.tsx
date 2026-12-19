/**
 * @file CalendarTimeGrid.tsx
 * @description The week and day layouts of the calendar on wider screens: a column per day with 24 hour rows, timed events placed and sized by their start and end (overlapping ones side by side), an all-day strip on top for dates without a time and spans of a day or more, and a line at the current time. Drag an event to move it by quarter hours (to another day too; with Shift into the other of two layers), drag its bottom edge to change its end, double-click an empty slot to add a row at that time. The grid opens scrolled to working hours.
 * Used by: the calendar view.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type DragEvent, type MouseEvent, type MutableRefObject, type ReactNode } from 'react';
import { Plus } from '@/items/icons/lucide';
import type { BaseRow } from '@/items/bases/types';
import { clockText, DAY_MINUTES, SNAP_MINUTES, snapMinutes, type CalendarDrag, type DayEvent, type TimedEvent } from './timeGridModel';

/** Pixels per hour. */
const HOUR_PX = 48;
const MINUTE_PX = HOUR_PX / 60;
/** Where the grid opens: a little before 08:00. */
const SCROLL_TO_MINUTE = 7.5 * 60;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const HOURS = Array.from({ length: 24 }, (_, h) => h);

interface Props {
  days: string[];
  today: string;
  allDay: Map<string, DayEvent[]>;
  timed: Map<string, TimedEvent[]>;
  readOnly: boolean;
  dragRef: MutableRefObject<CalendarDrag | null>;
  label: (row: BaseRow) => string;
  layerName: (layer: number) => string;
  styleOf: (row: BaseRow, layer: number) => CSSProperties;
  /** A chip of the all-day strip (the same chip the month grid draws). */
  renderChip: (e: DayEvent, day: string) => ReactNode;
  /** A drop on a day of the all-day strip. */
  onDropDay: (event: DragEvent, day: string) => void;
  /** A drop in the hour grid at a minute of a day (the pointer's place, snapped; a move has the grab offset taken off already), and whether Shift was held. */
  onDropTime: (day: string, minute: number, shift: boolean) => void;
  onAdd: (day: string, minute: number | null) => void;
  onOpen: (rowId: string) => void;
  onDragStart: (drag: CalendarDrag) => void;
  onDragEnd: () => void;
  /** The menu gestures of an event (right click, Shift+F10). */
  eventMenu?: (row: BaseRow, layer: number) => ButtonHTMLAttributes<HTMLButtonElement>;
}

/** Minutes since local midnight, refreshed every minute. */
function useNowMinute(): number {
  const read = () => {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  };
  const [now, setNow] = useState(read);
  useEffect(() => {
    const timer = setInterval(() => setNow(read()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function headerText(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  return `${WEEKDAYS[(d.getUTCDay() + 6) % 7] ?? ''} ${d.getUTCDate()}`;
}

export function CalendarTimeGrid(props: Props) {
  const { days, today, allDay, timed, readOnly, dragRef, label, layerName, styleOf, renderChip, onDropDay, onDropTime, onAdd, onOpen, onDragStart, onDragEnd, eventMenu } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const now = useNowMinute();
  const [ghost, setGhost] = useState<{ day: string; minute: number } | null>(null);
  const [overDay, setOverDay] = useState<string | null>(null);
  const columns = `3.5rem repeat(${days.length}, minmax(0, 1fr))`;

  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = SCROLL_TO_MINUTE * MINUTE_PX;
  }, [days.length]);

  /** The snapped minute under the pointer in a day column; for a move, where the event's start would land. Null when the event has no position. */
  const minuteAt = (event: MouseEvent, column: HTMLElement, forDrop: boolean): number | null => {
    const rect = column.getBoundingClientRect();
    const raw = (event.clientY - rect.top) / MINUTE_PX;
    const d = dragRef.current;
    const at = forDrop && d?.kind === 'move' ? raw - d.grab : raw;
    return Number.isFinite(at) ? Math.min(DAY_MINUTES - SNAP_MINUTES, Math.max(0, snapMinutes(at))) : null;
  };

  const endDrag = () => {
    setGhost(null);
    setOverDay(null);
    onDragEnd();
  };

  const block = (e: TimedEvent) => {
    const height = Math.max(e.bottom - e.top, SNAP_MINUTES) * MINUTE_PX;
    const time = `${clockText(e.top)} – ${clockText(e.bottom % DAY_MINUTES)}`;
    return (
      <div
        key={`${e.row.id}-${e.layer}`}
        className="absolute px-px"
        style={{ top: e.top * MINUTE_PX, height, left: `${(e.col / e.cols) * 100}%`, width: `${100 / e.cols}%` }}
      >
        <button
          type="button"
          draggable={!readOnly}
          data-testid="calendar-timed-event"
          onClick={() => onOpen(e.row.id)}
          {...eventMenu?.(e.row, e.layer)}
          onDragStart={(ev) => {
            ev.dataTransfer.effectAllowed = 'move';
            ev.dataTransfer.setData('text/plain', e.row.id);
            const rect = ev.currentTarget.getBoundingClientRect();
            onDragStart({ rowId: e.row.id, kind: 'move', layer: e.layer, grab: (ev.clientY - rect.top) / MINUTE_PX });
          }}
          onDragEnd={endDrag}
          style={styleOf(e.row, e.layer)}
          title={`${label(e.row)} (${layerName(e.layer)}), ${time}`}
          className={`flex h-full w-full flex-col overflow-hidden px-1.5 py-0.5 text-left text-xs focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none ${e.first ? 'rounded-t-md' : ''} ${e.last ? 'rounded-b-md' : ''}`}
        >
          <span className="truncate font-medium">{label(e.row)}</span>
          {height >= 32 ? <span className="truncate opacity-80">{time}</span> : null}
        </button>
        {e.last && !readOnly ? (
          <span
            role="presentation"
            aria-hidden="true"
            draggable
            data-testid="calendar-resize-time"
            onDragStart={(ev) => {
              ev.stopPropagation();
              ev.dataTransfer.effectAllowed = 'move';
              ev.dataTransfer.setData('text/plain', e.row.id);
              onDragStart({ rowId: e.row.id, kind: 'resize', layer: e.layer, grab: 0 });
            }}
            onDragEnd={endDrag}
            className="absolute inset-x-1 bottom-0 h-1.5 cursor-ns-resize"
          />
        ) : null}
      </div>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col border-t border-[var(--line)]" data-testid="calendar-time-grid">
      <div className="grid border-b border-[var(--line)] bg-[var(--paper-2)]" style={{ gridTemplateColumns: columns }}>
        <span aria-hidden="true" className="border-r border-[var(--line)]" />
        {days.map((d) => (
          <div key={d} className={`border-r border-[var(--line)] px-2 py-1 text-xs font-medium ${d === today ? 'text-[var(--coral-ink)]' : 'text-[var(--ink-2)]'}`}>
            <span className="sr-only">{d} </span>
            {headerText(d)}
          </div>
        ))}
      </div>
      <div className="grid border-b border-[var(--line)]" style={{ gridTemplateColumns: columns }} data-testid="calendar-all-day">
        <span className="border-r border-[var(--line)] px-1 py-1 text-right text-[11px] text-[var(--ink-2)]">All day</span>
        {days.map((d) => (
          <div
            key={d}
            role="group"
            aria-label={`All day, ${d}`}
            data-testid="calendar-day"
            data-day={d}
            onDragOver={(e) => {
              if (!dragRef.current) return;
              e.preventDefault();
              setOverDay(d);
              setGhost(null);
            }}
            onDrop={(e) => {
              setOverDay(null);
              onDropDay(e, d);
            }}
            onDoubleClick={(e) => e.target === e.currentTarget && onAdd(d, null)}
            className={`group/day flex min-h-9 min-w-0 flex-col gap-0.5 border-r border-[var(--line)] p-1 ${overDay === d ? 'bg-[var(--coral-soft)]' : 'bg-[var(--paper)]'}`}
          >
            <ul className="flex flex-col gap-0.5">{(allDay.get(d) ?? []).map((e) => renderChip(e, d))}</ul>
            {!readOnly ? (
              <button type="button" aria-label={`Add on ${d}`} onClick={() => onAdd(d, null)} className="flex h-5 w-5 items-center justify-center self-end rounded text-[var(--ink-2)] opacity-0 hover:bg-[var(--hover)] focus-visible:opacity-100 group-hover/day:opacity-100">
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>
        ))}
      </div>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto" data-testid="calendar-hours">
        <div className="relative grid" style={{ gridTemplateColumns: columns, height: 24 * HOUR_PX }}>
          <div aria-hidden="true" className="relative border-r border-[var(--line)]">
            {HOURS.slice(1).map((h) => (
              <span key={h} className="absolute right-1 -translate-y-1/2 text-[11px] text-[var(--ink-2)]" style={{ top: h * HOUR_PX }}>
                {clockText(h * 60)}
              </span>
            ))}
          </div>
          {days.map((d) => (
            <div
              key={d}
              role="group"
              aria-label={`Hours of ${d}`}
              data-testid="calendar-hour-column"
              data-day={d}
              onDragOver={(e) => {
                if (!dragRef.current) return;
                e.preventDefault();
                const minute = minuteAt(e, e.currentTarget, true);
                setOverDay(null);
                if (minute !== null && (ghost?.day !== d || ghost.minute !== minute)) setGhost({ day: d, minute });
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setGhost(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                const minute = minuteAt(e, e.currentTarget, true);
                setGhost(null);
                if (minute !== null) onDropTime(d, minute, e.shiftKey);
                else onDragEnd();
              }}
              onDoubleClick={(e) => {
                if (e.target === e.currentTarget && !readOnly) onAdd(d, minuteAt(e, e.currentTarget, false));
              }}
              className="relative border-r border-[var(--line)] bg-[var(--paper)]"
            >
              {HOURS.map((h) => (
                <span key={h} aria-hidden="true" className="pointer-events-none absolute inset-x-0 border-t border-[var(--line)]" style={{ top: h * HOUR_PX }} />
              ))}
              {(timed.get(d) ?? []).map(block)}
              {d === today ? (
                <span aria-hidden="true" data-testid="calendar-now" className="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-[var(--coral-strong)]" style={{ top: now * MINUTE_PX }} />
              ) : null}
              {ghost?.day === d ? (
                <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-dashed border-[var(--coral)]" style={{ top: ghost.minute * MINUTE_PX }}>
                  <span className="absolute left-1 top-0.5 rounded bg-[var(--paper)] px-1 text-[11px] text-[var(--ink)]">{clockText(ghost.minute)}</span>
                </span>
              ) : null}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
