/**
 * @file AgendaTimeline.test.tsx
 * @description Tests the schedule rail's drag and drop: a block grabbed by its middle and dropped without moving keeps its start, a drop writes exactly the start the dashed slot showed, and on a touch screen a long press lifts a block that the finger then carries to a new time, across a folded stretch of empty hours; a task dragged in from the list opens the rail to the whole working day, without folds.
 * Used by: Vitest.
 */
import { act, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TASKS_DRAG_TYPE, useTaskDragStore } from '@/stores/taskDragStore';
import type { Task } from '../types';
import { AgendaTimeline } from './AgendaTimeline';
import { FOLD_PX } from './agendaLayout';
import { LIFT_AFTER_MS } from './useAgendaTouchLift';

const TODAY = '2026-10-19';
const task: Task = { id: 't1', list: 'l', title: 'Standup', completed: false, dueDate: TODAY, dueTime: 10 * 60 + 15, durationMinutes: 30 };
const lunch: Task = { id: 't2', list: 'l', title: 'Lunch', completed: false, dueDate: TODAY, dueTime: 13 * 60, durationMinutes: 30 };
// The rail runs from 10:00 (y 0) to 14:00, 64 px an hour, with 11:00 to 13:00 folded into one FOLD_PX band: 13:00 is at 64 + FOLD_PX.
const day = [
  { task, start: 10 * 60 + 15, duration: 30 },
  { task: lunch, start: 13 * 60, duration: 30 },
];
const standup = () => screen.getAllByTestId('agenda-block').find((block) => block.getAttribute('data-task-id') === 't1') as HTMLElement;
const patchTasks = vi.hoisted(() => vi.fn());
vi.mock('@/stores/tasksStore', () => ({
  useTasksStore: { getState: () => ({ tasksById: { t1: task }, patchTasks, toggleComplete: vi.fn() }) },
}));

/** A drag event with the pointer at `y` and the payload a task drag carries. */
function dragEvent(type: 'dragStart' | 'dragOver' | 'drop', target: Element, y: number, store: Map<string, string>) {
  const dataTransfer = { types: [TASKS_DRAG_TYPE], setData: (k: string, v: string) => store.set(k, v), getData: (k: string) => store.get(k) ?? '', effectAllowed: 'move', dropEffect: 'move' };
  const event = createEvent[type](target);
  // jsdom has no DragEvent, so the fields are set by hand.
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
  Object.defineProperty(event, 'clientY', { value: y });
  fireEvent(target, event);
}

/** A pointer event of a touch pointer at `y`; jsdom has no PointerEvent, so the fields are set by hand. */
function touch(type: 'pointerDown' | 'pointerMove' | 'pointerUp', target: Element | Window, y: number) {
  const event = createEvent[type](target as Element);
  Object.defineProperty(event, 'pointerType', { value: 'touch' });
  Object.defineProperty(event, 'clientX', { value: 100 });
  Object.defineProperty(event, 'clientY', { value: y });
  act(() => {
    fireEvent(target, event);
  });
}

describe('AgendaTimeline drag', () => {
  beforeEach(() => patchTasks.mockClear());
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('keeps the start of a block grabbed by its middle and dropped without moving', () => {
    // "Now" is before the day's first task, so it neither widens nor unfolds the rail.
    vi.useFakeTimers({ now: new Date(2026, 9, 19, 9, 0), toFake: ['Date', 'setInterval', 'clearInterval'] });
    render(<AgendaTimeline timed={day} todayISO={TODAY} lists={new Map()} openTaskId={null} onOpen={vi.fn()} onToggle={vi.fn()} />);
    const grid = screen.getByTestId('agenda-grid');
    const block = standup();
    // 10:15 is a quarter hour below 10:00, so 16 px; the block is drawn 32 px tall.
    const gridTop = 300;
    vi.spyOn(grid, 'getBoundingClientRect').mockReturnValue({ top: gridTop } as DOMRect);
    vi.spyOn(block, 'getBoundingClientRect').mockReturnValue({ top: gridTop + 16 } as DOMRect);
    const payload = new Map<string, string>();
    const middle = gridTop + 16 + 16;
    dragEvent('dragStart', block, middle, payload);
    dragEvent('dragOver', grid, middle, payload);
    expect(screen.getByTestId('agenda-slot')).toHaveAttribute('data-start', String(10 * 60 + 15));
    dragEvent('drop', grid, middle, payload);
    expect(patchTasks).toHaveBeenCalledWith(['t1'], expect.objectContaining({ dueDate: TODAY, dueTime: 10 * 60 + 15 }), expect.any(String));
    // The drop is answered by the drag layer: the timeline flashes once.
    expect(grid).toHaveAttribute('data-gulp', 'true');
  });

  it('lifts a block on a touch long press and sets the time where the finger lets go', () => {
    vi.useFakeTimers({ now: new Date(2026, 9, 19, 9, 0), toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    render(<AgendaTimeline timed={day} todayISO={TODAY} lists={new Map()} openTaskId={null} onOpen={vi.fn()} onToggle={vi.fn()} />);
    const grid = screen.getByTestId('agenda-grid');
    const block = standup();
    const gridTop = 300;
    vi.spyOn(grid, 'getBoundingClientRect').mockReturnValue({ top: gridTop } as DOMRect);
    vi.spyOn(block, 'getBoundingClientRect').mockReturnValue({ top: gridTop + 16 } as DOMRect);

    // Resting a finger on the block (grabbed 24 px down) for the long press lifts it and shows its slot where it is.
    touch('pointerDown', block, gridTop + 16 + 24);
    expect(screen.queryByTestId('agenda-slot')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(LIFT_AFTER_MS + 20);
    });
    expect(screen.getByTestId('agenda-slot')).toHaveAttribute('data-start', String(10 * 60 + 15));

    // Carrying it down past the folded hours to a quarter hour under 13:00's line puts it at 13:15; lifting the finger writes that time.
    const at1315 = gridTop + 64 + FOLD_PX + 16 + 24;
    touch('pointerMove', window, at1315);
    expect(screen.getByTestId('agenda-slot')).toHaveAttribute('data-start', String(13 * 60 + 15));
    touch('pointerUp', window, at1315);
    expect(patchTasks).toHaveBeenCalledWith(['t1'], expect.objectContaining({ dueDate: TODAY, dueTime: 13 * 60 + 15 }), expect.any(String));
    expect(screen.queryByTestId('agenda-slot')).toBeNull();
  });

  it('does not lift a block when the finger moves first (that is a scroll)', () => {
    vi.useFakeTimers({ now: new Date(2026, 9, 19, 9, 0), toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    render(<AgendaTimeline timed={day} todayISO={TODAY} lists={new Map()} openTaskId={null} onOpen={vi.fn()} onToggle={vi.fn()} />);
    const block = standup();
    vi.spyOn(block, 'getBoundingClientRect').mockReturnValue({ top: 316 } as DOMRect);
    touch('pointerDown', block, 340);
    touch('pointerMove', block, 390);
    act(() => {
      vi.advanceTimersByTime(LIFT_AFTER_MS + 20);
    });
    expect(screen.queryByTestId('agenda-slot')).toBeNull();
    expect(patchTasks).not.toHaveBeenCalled();
  });

  it('opens the whole working day without folds while a task from the list is dragged, and folds again after', () => {
    vi.useFakeTimers({ now: new Date(2026, 9, 19, 9, 0), toFake: ['Date', 'setInterval', 'clearInterval'] });
    render(<AgendaTimeline timed={day} todayISO={TODAY} lists={new Map()} openTaskId={null} onOpen={vi.fn()} onToggle={vi.fn()} />);
    expect(screen.getAllByTestId('agenda-fold')).toHaveLength(1);
    act(() => useTaskDragStore.getState().start(['from-the-list']));
    expect(screen.queryAllByTestId('agenda-fold')).toHaveLength(0);
    expect(screen.getByText('08:00')).toBeInTheDocument();
    expect(screen.getByText('17:00')).toBeInTheDocument();
    act(() => useTaskDragStore.getState().end());
    expect(screen.getAllByTestId('agenda-fold')).toHaveLength(1);
    expect(screen.queryByText('08:00')).toBeNull();
  });

  it('keeps the rail as it is while one of its own blocks is dragged', () => {
    vi.useFakeTimers({ now: new Date(2026, 9, 19, 9, 0), toFake: ['Date', 'setInterval', 'clearInterval'] });
    render(<AgendaTimeline timed={day} todayISO={TODAY} lists={new Map()} openTaskId={null} onOpen={vi.fn()} onToggle={vi.fn()} />);
    act(() => useTaskDragStore.getState().start(['t1']));
    expect(screen.getAllByTestId('agenda-fold')).toHaveLength(1);
    act(() => useTaskDragStore.getState().end());
  });
});
