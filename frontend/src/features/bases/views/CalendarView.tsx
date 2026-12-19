/**
 * @file CalendarView.tsx
 * @description The calendar view: month, week and day layouts (an agenda list on phones) over one or more date or date-range fields drawn as layers. Week and day show an hour grid (CalendarTimeGrid) with timed events placed by their start and end and an all-day strip above. Drag a chip to another day to move its date, drag the end handle of a range to resize it, click an empty day to add a row on it, and drag from the "Unscheduled" list to schedule a row. Conditional colors tint chips; without one each layer has its own tag color.
 *
 * With two layers or more an event also moves to another layer (its date goes from one field to the other, in one undo
 * step): drop it on a layer of the legend (CalendarLayers), Shift+drop it on a day or a slot when there are exactly two,
 * or use its menu (right click, Shift+F10 or the context-menu key; the "..." button in the phone agenda).
 * Used by: the base view.
 */
import { useMemo, useRef, useState, type ButtonHTMLAttributes, type DragEvent } from 'react';
import { toastError } from '@frameer/components';
import { ChevronLeft, ChevronRight, MoreHorizontal, Plus } from '@/items/icons/lucide';
import { useIsMobile } from '@frameer/shell/useShellMode';
import { getTodayISO } from '@/lib/dateUtils';
import { cellOf } from '@/items/bases/evaluate';
import { cellText } from '@/items/bases/format';
import type { BaseRow } from '@/items/bases/types';
import { anchorOf, type PanelAnchor } from '@/items/ui/anchor';
import { FloatingPanel } from '@/items/ui/FloatingPanel';
import { MenuList } from '@/items/ui/MenuList';
import { useRowColors } from '../colors';
import { setViewConfig } from '../docOps';
import { addDays, addMonths, eventsByDay, monthGrid, moveValueTo, rangeOfRow, resizeValueTo, weekDays } from './calendarModel';
import { CalendarLayerLegend, type LayerDrag } from './CalendarLayers';
import { layerMenuEntries } from './layerMenu';
import { hasLayerValue, layerMoveCells, layerMoveRefusal, layerRefusal, layerValueFor, otherLayer } from './layerMove';
import { CalendarTimeGrid } from './CalendarTimeGrid';
import { inHourGrid, isTimedValue, minuteOfDay, moveTimedTo, resizeTimedTo, stampOf, timedByDay, type CalendarDrag, type DayEvent, type TimedEvent } from './timeGridModel';
import type { ViewSurfaceProps } from './types';
import { calendarConfig, type CalendarMode } from './viewConfig';
import { hueAt, hueChipStyle } from '@frameer/lib/hues';

const MAX_CHIPS = 4;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function titleOf(mode: CalendarMode, anchor: string): string {
  const d = new Date(`${anchor}T00:00:00Z`);
  if (mode === 'month') return d.toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
  if (mode === 'day') return d.toLocaleDateString(undefined, { dateStyle: 'full', timeZone: 'UTC' });
  const days = weekDays(anchor);
  const a = new Date(`${days[0]}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const b = new Date(`${days[6]}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  return `${a} – ${b}`;
}

export function CalendarView({ doc, view, rows, byId, actions, readOnly, onExpand, update, hasMore, onLoadMore }: ViewSurfaceProps) {
  const cfg = useMemo(() => calendarConfig(doc, view), [doc, view]);
  const layers = useMemo(() => cfg.dateFields.flatMap((id) => (doc.fields[id] ? [doc.fields[id]] : [])), [doc, cfg.dateFields]);
  const colors = useRowColors(doc, view);
  const mobile = useIsMobile();
  const today = getTodayISO();
  const [anchor, setAnchor] = useState(today);
  const drag = useRef<CalendarDrag | null>(null);
  const [over, setOver] = useState<string | null>(null);
  /** The dragged event as the layer legend shows it; the ref above is what the drops read. */
  const [dragging, setDragging] = useState<LayerDrag | null>(null);
  const [menu, setMenu] = useState<{ rowId: string; layer: number; anchor: PanelAnchor } | null>(null);
  const mode: CalendarMode = mobile ? 'month' : cfg.mode;
  const primary = doc.fields[doc.primaryField];

  const days = useMemo(() => (mode === 'month' ? monthGrid(anchor) : mode === 'week' ? weekDays(anchor) : [anchor]), [mode, anchor]);
  const timeGrid = !mobile && mode !== 'month';
  const events = useMemo(() => eventsByDay(rows, layers, days, timeGrid ? inHourGrid : undefined), [rows, layers, days, timeGrid]);
  const timed = useMemo(() => (timeGrid ? timedByDay(rows, layers, days) : new Map<string, TimedEvent[]>()), [rows, layers, days, timeGrid]);
  const lead = layers[0];
  const unscheduled = useMemo(() => (lead ? rows.filter((r) => !rangeOfRow(r, lead)) : []), [rows, lead]);

  if (!lead) {
    return (
      <p className="p-6 text-sm text-[var(--ink-2)]" data-testid="calendar-setup">
        This calendar needs a date field. Add one with Field in the toolbar, then pick it under Layout.
      </p>
    );
  }

  const label = (row: BaseRow) => (primary ? cellText(primary, cellOf(row, primary)) : '') || 'Untitled';
  const step = (dir: -1 | 1) => setAnchor(mode === 'month' ? addMonths(anchor, dir) : addDays(anchor, dir * (mode === 'week' ? 7 : 1)));

  const startDrag = (d: CalendarDrag) => {
    drag.current = d;
    const row = byId.get(d.rowId);
    const field = layers[d.layer];
    setDragging({ layer: d.layer, movable: d.kind === 'move' && Boolean(row && field && hasLayerValue(row, field)) });
  };

  const endDrag = () => {
    drag.current = null;
    setOver(null);
    setDragging(null);
  };

  /** Moves a row's date from one layer to another (to `value` when the drop placed it on a day), or says why not. */
  const moveLayer = (row: BaseRow, from: number, to: number, value?: unknown) => {
    const a = layers[from];
    const b = layers[to];
    if (!a || !b || readOnly) return;
    const refusal = layerMoveRefusal(a, b);
    if (refusal) {
      toastError(refusal);
      return;
    }
    actions.setCells({ [row.id]: layerMoveCells(row, a, b, value) }, byId, `Move to ${b.name}`);
  };

  /** Ends a drop: the dragged row, the layer it writes (the other one of two on a Shift-drop of a move) and that layer's value before the drop. */
  const takeDrop = (shift: boolean) => {
    const d = drag.current;
    endDrag();
    const row = d ? byId.get(d.rowId) : undefined;
    if (!d || !row || readOnly) return null;
    const to = (shift && d.kind === 'move' ? otherLayer(layers.length, d.layer) : null) ?? d.layer;
    const from = layers[d.layer];
    const field = layers[to];
    if (!from || !field) return null;
    return { d, row, to, field, current: to === d.layer ? cellOf(row, field) : layerValueFor(cellOf(row, from), field) };
  };

  const write = (t: NonNullable<ReturnType<typeof takeDrop>>, next: unknown) => {
    if (t.to !== t.d.layer) {
      moveLayer(t.row, t.d.layer, t.to, next);
      return;
    }
    const refusal = layerRefusal(t.field);
    if (refusal) {
      toastError(refusal);
      return;
    }
    actions.setCells({ [t.row.id]: { [t.field.id]: next } }, byId, t.d.kind === 'resize' ? 'Resize event' : 'Move event');
  };

  const drop = (event: DragEvent, day: string) => {
    event.preventDefault();
    const t = takeDrop(event.shiftKey);
    if (t) write(t, t.d.kind === 'resize' ? resizeValueTo(t.current, day) : moveValueTo(t.current, day));
  };

  /** A drop in the hour grid: a move writes the new start time (keeping the length), a resize the new end. A field without times moves by days. */
  const dropTime = (day: string, minute: number, shift: boolean) => {
    const t = takeDrop(shift);
    if (!t) return;
    const { current } = t;
    const at = minuteOfDay(day) + minute;
    const timedField = t.field.config.time === true || isTimedValue(current);
    write(t, t.d.kind === 'resize' ? (isTimedValue(current) ? resizeTimedTo(current, at) : resizeValueTo(current, day)) : timedField ? moveTimedTo(current, at) : moveValueTo(current, day));
  };

  /** The menu gestures of an event (right click, Shift+F10, the context-menu key); none with a single layer, where the menu would only say Open. */
  const eventMenu = (row: BaseRow, layer: number): ButtonHTMLAttributes<HTMLButtonElement> =>
    layers.length < 2 || readOnly
      ? {}
      : {
          'aria-keyshortcuts': 'Shift+F10',
          onContextMenu: (ev) => {
            ev.preventDefault();
            setMenu({ rowId: row.id, layer, anchor: { x: ev.clientX, y: ev.clientY } });
          },
          onKeyDown: (ev) => {
            if (ev.key !== 'ContextMenu' && !(ev.key === 'F10' && ev.shiftKey)) return;
            ev.preventDefault();
            setMenu({ rowId: row.id, layer, anchor: anchorOf(ev.currentTarget) });
          },
        };

  /** Adds a row on a day, at a time of it when the slot of the hour grid was chosen and the field keeps times. */
  const addOn = async (day: string, minute: number | null = null) => {
    if (readOnly) return;
    const value = minute !== null && lead.config.time === true ? stampOf(minuteOfDay(day) + minute) : day;
    const row = await actions.addRow({ [lead.id]: value });
    if (row) onExpand(row.id);
  };

  const styleOf = (row: BaseRow, layer: number) => colors.row(row) ?? hueChipStyle(hueAt(layer));

  const chip = (e: DayEvent, day: string) => {
    const style = styleOf(e.row, e.layer);
    return (
      <li key={`${e.row.id}-${e.layer}`} className="flex">
        <button
          type="button"
          draggable={!readOnly}
          data-testid="calendar-event"
          onClick={() => onExpand(e.row.id)}
          {...eventMenu(e.row, e.layer)}
          onDragStart={(ev) => {
            ev.dataTransfer.effectAllowed = 'move';
            ev.dataTransfer.setData('text/plain', e.row.id);
            startDrag({ rowId: e.row.id, kind: 'move', layer: e.layer, grab: 0 });
          }}
          onDragEnd={endDrag}
          style={style}
          className={`min-w-0 flex-1 truncate px-1.5 py-0.5 text-left text-xs font-medium focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none ${e.first || day === days[0] ? 'rounded-l-md' : ''} ${e.last ? 'rounded-r-md' : ''}`}
          title={`${label(e.row)} (${layers[e.layer]?.name ?? ''})`}
        >
          {e.first || day === days[0] || mode !== 'month' ? label(e.row) : ' '}
        </button>
        {e.last && !readOnly && !mobile ? (
          <span
            role="presentation"
            draggable
            aria-hidden="true"
            data-testid="calendar-resize"
            onDragStart={(ev) => {
              ev.stopPropagation();
              ev.dataTransfer.effectAllowed = 'move';
              ev.dataTransfer.setData('text/plain', e.row.id);
              startDrag({ rowId: e.row.id, kind: 'resize', layer: e.layer, grab: 0 });
            }}
            onDragEnd={endDrag}
            style={style}
            className="w-1.5 flex-shrink-0 cursor-ew-resize rounded-r-md opacity-70"
          />
        ) : null}
        {mobile && layers.length > 1 && !readOnly ? (
          <button
            type="button"
            aria-label={`More for ${label(e.row)}`}
            data-testid="calendar-event-more"
            onClick={(ev) => setMenu({ rowId: e.row.id, layer: e.layer, anchor: anchorOf(ev.currentTarget) })}
            className="ml-1 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-md text-[var(--ink-2)] hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:outline-none"
          >
            <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : null}
      </li>
    );
  };

  const dayCell = (day: string) => {
    const list = events.get(day) ?? [];
    const outside = day.slice(0, 7) !== anchor.slice(0, 7);
    const limit = MAX_CHIPS;
    return (
      <div
        key={day}
        role="gridcell"
        data-testid="calendar-day"
        data-day={day}
        onDragOver={(e) => {
          if (drag.current) {
            e.preventDefault();
            setOver(day);
          }
        }}
        onDrop={(e) => drop(e, day)}
        onDoubleClick={(e) => e.target === e.currentTarget && void addOn(day)}
        className={`group/day relative flex min-w-0 flex-col gap-0.5 border-b border-r border-[var(--line)] p-1 min-h-[88px] ${over === day ? 'bg-[var(--coral-soft)]' : outside ? 'bg-[var(--paper-2)]' : 'bg-[var(--paper)]'}`}
      >
        <div className="flex items-center justify-between">
          <span aria-current={day === today ? 'date' : undefined} className={`flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-xs ${day === today ? 'bg-[var(--coral-strong)] font-semibold text-white' : 'text-[var(--ink-2)]'}`}><span className="sr-only">{day} </span>{Number(day.slice(8))}</span>
          {!readOnly ? (
            <button type="button" aria-label={`Add on ${day}`} onClick={() => void addOn(day)} className="flex h-6 w-6 items-center justify-center rounded text-[var(--ink-2)] opacity-0 hover:bg-[var(--hover)] focus-visible:opacity-100 group-hover/day:opacity-100">
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ) : null}
        </div>
        <ul className="flex flex-col gap-0.5">{list.slice(0, limit).map((e) => chip(e, day))}</ul>
        {list.length > limit ? (
          <button type="button" onClick={() => { update((d) => setViewConfig(d, view.id, { mode: 'day' })); setAnchor(day); }} className="text-left text-xs text-[var(--ink-2)] hover:underline">
            +{list.length - limit} more
          </button>
        ) : null}
      </div>
    );
  };

  const menuRow = menu ? byId.get(menu.rowId) : undefined;
  const agendaDays = days.filter((d) => d.slice(0, 7) === anchor.slice(0, 7) && (events.get(d)?.length ?? 0) > 0);

  return (
    <div className="flex min-h-0 flex-1" data-testid="calendar">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--line)] px-3 py-2">
          <h2 className="mr-2 text-[15px] font-semibold text-[var(--ink)]" aria-live="polite" data-testid="calendar-title">
            {titleOf(mode, anchor)}
          </h2>
          <button type="button" aria-label="Previous" onClick={() => step(-1)} className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-[var(--hover)]">
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <button type="button" onClick={() => setAnchor(today)} className="h-8 rounded-md border border-[var(--line-2)] px-2.5 text-[13px] text-[var(--ink)] hover:bg-[var(--hover)]">
            Today
          </button>
          <button type="button" aria-label="Next" onClick={() => step(1)} className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-[var(--hover)]">
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
          {!mobile ? (
            <div role="group" aria-label="Calendar layout" className="ml-auto flex rounded-lg border border-[var(--line-2)] p-0.5">
              {(['month', 'week', 'day'] as const).map((m) => (
                <button key={m} type="button" aria-pressed={cfg.mode === m} onClick={() => update((d) => setViewConfig(d, view.id, { mode: m }))} className={`h-7 rounded-md px-2.5 text-[13px] capitalize ${cfg.mode === m ? 'bg-[var(--coral-soft)] text-[var(--coral-ink)]' : 'text-[var(--ink-2)] hover:bg-[var(--hover)]'}`}>
                  {m}
                </button>
              ))}
            </div>
          ) : null}
        </div>
        {layers.length > 1 ? (
          <div className="border-b border-[var(--line)] px-3 py-1.5">
            <CalendarLayerLegend
              layers={layers}
              drag={readOnly ? null : dragging}
              tinted={view.colors.length > 0}
              onDropLayer={(to) => {
                const d = drag.current;
                endDrag();
                const row = d ? byId.get(d.rowId) : undefined;
                if (d && row) moveLayer(row, d.layer, to);
              }}
            />
          </div>
        ) : null}
        {mobile ? (
          <ul className="flex-1 overflow-y-auto" aria-label="Agenda" data-testid="calendar-agenda">
            {agendaDays.length === 0 ? <li className="p-4 text-sm text-[var(--ink-2)]">Nothing scheduled this month.</li> : null}
            {agendaDays.map((d) => (
              <li key={d} className="border-b border-[var(--line)] p-3">
                <div className="mb-1 text-xs font-medium text-[var(--ink-2)]">{new Date(`${d}T00:00:00Z`).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' })}</div>
                <ul className="flex flex-col gap-1">{(events.get(d) ?? []).map((e) => chip(e, d))}</ul>
              </li>
            ))}
          </ul>
        ) : timeGrid ? (
          <CalendarTimeGrid
            days={days}
            today={today}
            allDay={events}
            timed={timed}
            readOnly={readOnly}
            dragRef={drag}
            label={label}
            layerName={(layer) => layers[layer]?.name ?? ''}
            styleOf={styleOf}
            renderChip={chip}
            onDropDay={drop}
            onDropTime={dropTime}
            onAdd={(day, minute) => void addOn(day, minute)}
            onOpen={onExpand}
            onDragStart={startDrag}
            onDragEnd={endDrag}
            eventMenu={eventMenu}
          />
        ) : (
          <div role="grid" aria-label="Calendar" className="flex min-h-0 flex-1 flex-col overflow-auto border-l border-t border-[var(--line)]">
            <div role="row" className="grid grid-cols-7">
              {WEEKDAYS.map((d) => (
                <div key={d} role="columnheader" className="border-b border-r border-[var(--line)] bg-[var(--paper-2)] px-2 py-1 text-xs font-medium text-[var(--ink-2)]">
                  {d}
                </div>
              ))}
            </div>
            <div role="row" className="grid flex-1 grid-cols-7" style={{ gridTemplateRows: `repeat(${days.length / 7}, minmax(88px, 1fr))` }}>
              {days.map((d) => dayCell(d))}
            </div>
          </div>
        )}
        {hasMore ? (
          <button type="button" onClick={onLoadMore} className="m-2 h-8 self-start rounded-md border border-[var(--line)] px-3 text-[13px] text-[var(--ink-2)]">
            Load more rows
          </button>
        ) : null}
      </div>
      {!mobile ? (
        <aside aria-label="Unscheduled" data-testid="calendar-unscheduled" className="hidden w-52 flex-shrink-0 flex-col border-l border-[var(--line)] bg-[var(--paper)] md:flex">
          <h3 className="border-b border-[var(--line)] px-3 py-2 text-xs font-medium text-[var(--ink-2)]">Unscheduled ({unscheduled.length})</h3>
          <ul className="flex-1 space-y-1 overflow-y-auto p-2">
            {unscheduled.slice(0, 100).map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  draggable={!readOnly}
                  onClick={() => onExpand(r.id)}
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('text/plain', r.id);
                    startDrag({ rowId: r.id, kind: 'move', layer: 0, grab: 0 });
                  }}
                  onDragEnd={endDrag}
                  className="w-full truncate rounded-md border border-[var(--line)] px-2 py-1 text-left text-xs text-[var(--ink)] hover:bg-[var(--hover)]"
                >
                  {label(r)}
                </button>
              </li>
            ))}
          </ul>
        </aside>
      ) : null}
      {menu && menuRow ? (
        <FloatingPanel anchor={menu.anchor} onClose={() => setMenu(null)} label={`${label(menuRow)} actions`} role="menu" sheet={mobile} className="w-[260px]">
          <MenuList onDone={() => setMenu(null)} entries={layerMenuEntries(menuRow, menu.layer, { layers, onOpen: onExpand, onMove: (row, from, to) => moveLayer(row, from, to) })} />
        </FloatingPanel>
      ) : null}
    </div>
  );
}
