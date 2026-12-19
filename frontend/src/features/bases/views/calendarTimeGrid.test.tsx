/**
 * @file calendarTimeGrid.test.tsx
 * @description The calendar's hour grid: timed events sit at their time with their length, dates alone sit in the all-day strip, the now line marks today, and a drop or a double-click reports the quarter hour under the pointer (less the grab offset of a move).
 * Used by: Vitest.
 */
import { createRef, type MutableRefObject } from 'react';
import { createEvent, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { BaseRow, FieldDef } from '@/items/bases/types';
import { CalendarTimeGrid } from './CalendarTimeGrid';
import { eventsByDay } from './calendarModel';
import { inHourGrid, timedByDay, type CalendarDrag, type DayEvent } from './timeGridModel';

const when: FieldDef = { id: 'f_t', name: 'When', type: 'date', config: { time: true } };
const row = (id: string, data: Record<string, unknown>): BaseRow => ({ id, data, calc: {}, hlc: {} }) as unknown as BaseRow;
const days = ['2026-03-02', '2026-03-03'];
/** 48 px per hour. */
const PX = 48 / 60;

function setup(drag: CalendarDrag | null = null) {
  const rows = [row('a', { f_t: { start: '2026-03-02T09:00', end: '2026-03-02T10:30' } }), row('b', { f_t: '2026-03-03' })];
  const ref = createRef<CalendarDrag | null>() as MutableRefObject<CalendarDrag | null>;
  ref.current = drag;
  const onDropTime = vi.fn();
  const onAdd = vi.fn();
  render(
    <CalendarTimeGrid
      days={days}
      today="2026-03-03"
      allDay={eventsByDay(rows, [when], days, inHourGrid)}
      timed={timedByDay(rows, [when], days)}
      readOnly={false}
      dragRef={ref}
      label={(r) => r.id}
      layerName={() => 'When'}
      styleOf={() => ({})}
      renderChip={(e: DayEvent) => <li key={e.row.id} data-testid="chip">{e.row.id}</li>}
      onDropDay={vi.fn()}
      onDropTime={onDropTime}
      onAdd={onAdd}
      onOpen={vi.fn()}
      onDragStart={(d) => (ref.current = d)}
      onDragEnd={vi.fn()}
    />,
  );
  return { onDropTime, onAdd };
}

describe('the calendar hour grid', () => {
  it('places a timed event by its start and length and a date alone in the all-day strip', () => {
    setup();
    const event = screen.getByTestId('calendar-timed-event');
    const box = event.parentElement;
    expect(box?.style.top).toBe(`${9 * 60 * PX}px`);
    expect(box?.style.height).toBe(`${90 * PX}px`);
    expect(screen.getByTestId('chip')).toHaveTextContent('b');
    expect(screen.getAllByTestId('calendar-now')).toHaveLength(1);
    expect(screen.getAllByTestId('calendar-hour-column')[1]?.querySelector('[data-testid=calendar-now]')).not.toBeNull();
  });

  it('reports a drop at the snapped quarter hour, less where the event was grabbed', () => {
    const { onDropTime } = setup({ rowId: 'a', kind: 'move', layer: 0, grab: 30 });
    const column = screen.getAllByTestId('calendar-hour-column')[1];
    if (!column) throw new Error('no column');
    // jsdom has no DragEvent, so the pointer position is set on the event by hand.
    const drop = createEvent.drop(column);
    Object.defineProperty(drop, 'clientY', { value: (14 * 60 + 52) * PX });
    Object.defineProperty(drop, 'shiftKey', { value: false });
    fireEvent(column, drop);
    expect(onDropTime).toHaveBeenCalledWith('2026-03-03', 14 * 60 + 15, false);
  });

  it('adds at the quarter hour of a double-click', () => {
    const { onAdd } = setup();
    const column = screen.getAllByTestId('calendar-hour-column')[0];
    if (!column) throw new Error('no column');
    fireEvent.doubleClick(column, { clientY: (8 * 60 + 50) * PX });
    expect(onAdd).toHaveBeenCalledWith('2026-03-02', 8 * 60 + 45);
  });
});
