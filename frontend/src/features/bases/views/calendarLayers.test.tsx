/**
 * @file calendarLayers.test.tsx
 * @description The calendar's layer moves in the view: dragging an event turns the layer legend into drop targets ("Move to Start", a read-only field saying why it refuses), a drop writes both cells in one step, a Shift-drop on a day writes the other of two layers there, the hour grid's Shift-drop does too, the event menu (right click, Shift+F10) moves it, and phones reach the menu through the agenda's "..." button.
 * Used by: Vitest.
 */
import { createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyBaseDoc, newViewDef, type BaseDoc, type BaseRow, type FieldDef } from '@/items/bases/types';
import type { RowActions } from '../grid/useRowActions';
import { CalendarView } from './CalendarView';

const mobile = vi.hoisted(() => ({ on: false }));
vi.mock('@frameer/shell/useShellMode', () => ({ useIsMobile: () => mobile.on, useIsCompact: () => mobile.on }));
vi.mock('@/lib/dateUtils', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/dateUtils')>()), getTodayISO: () => '2026-03-04' }));
const toasts = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock('@frameer/components', async (importOriginal) => ({ ...(await importOriginal<typeof import('@frameer/components')>()), toastError: toasts.error }));

const name: FieldDef = { id: 'f_name', name: 'Name', type: 'text', config: {} };
const due: FieldDef = { id: 'f_due', name: 'Due', type: 'date', config: {} };
const start: FieldDef = { id: 'f_start', name: 'Start', type: 'date', config: { time: true } };
const signed: FieldDef = { id: 'f_signed', name: 'Signed', type: 'date', config: {}, readOnly: true };

const row = (id: string, data: Record<string, unknown>): BaseRow => ({ id, data, calc: {}, hlc: {} }) as unknown as BaseRow;

function setup(layers: FieldDef[], data: Record<string, unknown>, mode: 'month' | 'week' = 'month') {
  const base = emptyBaseDoc('UTC');
  const view = { ...newViewDef('v_cal', 'Calendar', 'calendar'), config: { dateFields: layers.map((f) => f.id), mode } };
  const doc: BaseDoc = { ...base, primaryField: 'f_name', fields: { f_name: name, f_due: due, f_start: start, f_signed: signed }, fieldOrder: ['f_name', 'f_due', 'f_start', 'f_signed'], views: { v_cal: view }, viewOrder: ['v_cal'] };
  const rows = [row('r1', { f_name: 'Launch', ...data })];
  const setCells = vi.fn();
  const actions = { setCells } as unknown as RowActions;
  render(
    <CalendarView doc={doc} view={view} fields={[name, due, start]} rows={rows} byId={new Map(rows.map((r) => [r.id, r]))} actions={actions} readOnly={false} hasMore={false} onLoadMore={vi.fn()} onExpand={vi.fn()} update={vi.fn()} />,
  );
  return { setCells };
}

const transfer = () => ({ dataTransfer: { setData: vi.fn(), effectAllowed: '', dropEffect: '' } });
/** jsdom has no DragEvent, so Shift and the pointer's place are set on the drop by hand. */
const shiftDrop = (el: HTMLElement) => {
  const drop = createEvent.drop(el, transfer());
  Object.defineProperty(drop, 'shiftKey', { value: true });
  Object.defineProperty(drop, 'clientY', { value: 0 });
  fireEvent(el, drop);
};
const layerChip = (text: string) => {
  const chip = screen.getAllByTestId('calendar-layer').find((el) => el.textContent?.includes(text));
  if (!chip) throw new Error(`no layer chip ${text}`);
  return chip;
};

describe('moving a calendar event to another layer', () => {
  beforeEach(() => {
    mobile.on = false;
    toasts.error.mockReset();
  });

  it('shows no legend with a single layer', () => {
    setup([due], { f_due: '2026-03-10' });
    expect(screen.queryByTestId('calendar-layers')).toBeNull();
  });

  it('turns the legend into drop targets while an event is dragged and moves it on a drop', () => {
    const { setCells } = setup([due, start], { f_due: '2026-03-10' });
    expect(screen.getAllByTestId('calendar-layer').map((el) => el.textContent)).toEqual(['Due', 'Start']);
    fireEvent.dragStart(screen.getByTestId('calendar-event'), transfer());
    const target = layerChip('Move to Start');
    expect(screen.getByTestId('calendar-layer-hint')).toHaveTextContent('Shift+drop on a day moves it to Start');
    fireEvent.dragOver(target, transfer());
    expect(target.className).toContain('ring-[var(--coral)]');
    fireEvent.drop(target, transfer());
    expect(setCells).toHaveBeenCalledWith({ r1: { f_start: '2026-03-10', f_due: null } }, expect.any(Map), 'Move to Start');
    expect(screen.queryByText('Move to Start')).toBeNull();
  });

  it('says why a read-only layer refuses and writes nothing', () => {
    const { setCells } = setup([due, signed], { f_due: '2026-03-10' });
    fireEvent.dragStart(screen.getByTestId('calendar-event'), transfer());
    const target = layerChip('Signed is read-only');
    expect(target).toHaveAttribute('aria-disabled', 'true');
    fireEvent.drop(target, transfer());
    expect(setCells).not.toHaveBeenCalled();
  });

  it('offers no layer target for a row dragged from the unscheduled list', () => {
    setup([due, start], { f_start: '2026-03-10T09:00' });
    const item = within(screen.getByTestId('calendar-unscheduled')).getByText('Launch');
    fireEvent.dragStart(item, transfer());
    expect(screen.queryByText('Move to Start')).toBeNull();
  });

  it('writes the other layer on the day of a Shift-drop, dropping the time for a date-only field', () => {
    const { setCells } = setup([start, due], { f_start: '2026-03-10T09:00' });
    fireEvent.dragStart(screen.getByTestId('calendar-event'), transfer());
    const day = screen.getAllByTestId('calendar-day').find((el) => el.dataset.day === '2026-03-12');
    if (!day) throw new Error('no day');
    shiftDrop(day);
    expect(setCells).toHaveBeenCalledWith({ r1: { f_due: '2026-03-12', f_start: null } }, expect.any(Map), 'Move to Due');
  });

  it('moves within the layer on a drop without Shift, and refuses a read-only layer with the reason', () => {
    const { setCells } = setup([signed, due], { f_signed: '2026-03-10' });
    fireEvent.dragStart(screen.getByTestId('calendar-event'), transfer());
    const day = screen.getAllByTestId('calendar-day').find((el) => el.dataset.day === '2026-03-12');
    if (!day) throw new Error('no day');
    fireEvent.drop(day, transfer());
    expect(setCells).not.toHaveBeenCalled();
    expect(toasts.error).toHaveBeenCalledWith('Signed is read-only');
  });

  it('writes the other layer at the slot of a Shift-drop in the hour grid', () => {
    const { setCells } = setup([due, start], { f_due: '2026-03-03' }, 'week');
    fireEvent.dragStart(screen.getByTestId('calendar-event'), transfer());
    const column = screen.getAllByTestId('calendar-hour-column').find((el) => el.dataset.day === '2026-03-05');
    if (!column) throw new Error('no column');
    // jsdom lays nothing out, so the drop lands at the top of the column: midnight.
    shiftDrop(column);
    expect(setCells).toHaveBeenCalledWith({ r1: { f_start: '2026-03-05T00:00', f_due: null } }, expect.any(Map), 'Move to Start');
  });

  it('moves an event from its menu, opened with a right click or Shift+F10', () => {
    const { setCells } = setup([due, start], { f_due: '2026-03-10' });
    const event = screen.getByTestId('calendar-event');
    expect(event).toHaveAttribute('aria-keyshortcuts', 'Shift+F10');
    fireEvent.contextMenu(event);
    expect(screen.getByRole('menuitem', { name: /Move to Start/ })).toBeEnabled();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    fireEvent.keyDown(event, { key: 'F10', shiftKey: true });
    fireEvent.click(screen.getByRole('menuitem', { name: /Move to Start/ }));
    expect(setCells).toHaveBeenCalledWith({ r1: { f_start: '2026-03-10', f_due: null } }, expect.any(Map), 'Move to Start');
  });

  it('reaches the menu on a phone through the agenda button', () => {
    mobile.on = true;
    const { setCells } = setup([due, start], { f_due: '2026-03-10' });
    expect(screen.queryByTestId('calendar-unscheduled')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More for Launch' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Move to Start/ }));
    expect(setCells).toHaveBeenCalledWith({ r1: { f_start: '2026-03-10', f_due: null } }, expect.any(Map), 'Move to Start');
  });
});
