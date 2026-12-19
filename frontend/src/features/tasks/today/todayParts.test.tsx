/**
 * @file todayParts.test.tsx
 * @description Tests the parts of Today: the header names the date, what is left and the ring; the "from earlier" row folds the overdue tasks into one row that moves them all to today and opens into the tasks with their old dates; the phone's schedule folds what is over, marks what runs now and shows the next two; and a task row leaves out its day under Today and never spells its priority.
 * Used by: Vitest.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../types';

const patchTasks = vi.hoisted(() => vi.fn());
vi.mock('@/stores/tasksStore', () => ({
  useTasksStore: Object.assign(() => undefined, { getState: () => ({ patchTasks, tasksById: {} }) }),
  announceCompletion: vi.fn(),
  dropAnnouncement: vi.fn(),
}));
const shell = vi.hoisted(() => ({ phone: false }));
vi.mock('@frameer/shell/useShellMode', async (original) => ({ ...(await original<typeof import('@frameer/shell/useShellMode')>()), useIsMobile: () => shell.phone }));

const { AgendaHeader } = await import('./AgendaHeader');
const { OverdueBanner } = await import('./OverdueBanner');
const { PhoneSchedule } = await import('./PhoneSchedule');
const { TaskMeta } = await import('../TaskMeta');

const TODAY = '2026-12-13';
const make = (id: string, patch: Partial<Task> = {}): Task => ({ id, list: 'l', title: id, completed: false, dueDate: TODAY, ...patch });

beforeEach(() => {
  // Sunday 13 December 2026, 14:12.
  vi.useFakeTimers({ now: new Date(2026, 11, 13, 14, 12), toFake: ['Date'] });
  shell.phone = false;
  patchTasks.mockClear();
});
afterEach(() => vi.useRealTimers());

describe('AgendaHeader', () => {
  it('makes the date the heading, says what is left and rings what is done', () => {
    render(<AgendaHeader counts={{ done: 6, left: 28, overdue: 14 }} workLeft={480} />);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Today, Sunday 13 December');
    expect(screen.getByTestId('agenda-subline')).toHaveTextContent('28 to go · about 8h of work');
    expect(screen.getByRole('img', { name: '6 of 34 done today' })).toBeInTheDocument();
  });

  it('draws no ring and no line on an empty day', () => {
    render(<AgendaHeader counts={{ done: 0, left: 0, overdue: 3 }} workLeft={0} />);
    expect(screen.queryByTestId('progress-ring')).toBeNull();
    expect(screen.queryByTestId('agenda-subline')).toBeNull();
  });
});

describe('OverdueBanner (from earlier)', () => {
  const late = [make('Draft the newsletter', { dueDate: '2026-12-05' }), make('Buy compost', { dueDate: '2026-12-06' })];
  const props = { todayISO: TODAY, lists: new Map(), onOpen: vi.fn(), onToggle: vi.fn() };

  it('is one row that names the count and moves them all to today', () => {
    render(<OverdueBanner tasks={late} {...props} />);
    const row = within(screen.getByRole('region', { name: 'From earlier' }));
    expect(row.getByText('2 from earlier')).toBeInTheDocument();
    expect(row.getByTestId('overdue-was')).toHaveTextContent('Draft the newsletter and 1 more');
    expect(screen.queryByRole('list', { name: 'Tasks from earlier' })).toBeNull();
    fireEvent.click(row.getByRole('button', { name: 'Move all to today' }));
    expect(patchTasks).toHaveBeenCalledWith(['Draft the newsletter', 'Buy compost'], { dueDate: TODAY }, 'Moved 2 tasks to today');
  });

  it('opens into the tasks themselves, each with its old date', () => {
    render(<OverdueBanner tasks={late} {...props} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show the tasks from earlier' }));
    const list = within(screen.getByRole('list', { name: 'Tasks from earlier' }));
    expect(list.getAllByTestId('anytime-row')).toHaveLength(2);
    expect(list.getAllByTestId('due-badge')[0]).toHaveTextContent('Dec 5');
  });

  it('draws nothing when nothing is overdue', () => {
    const { container } = render(<OverdueBanner tasks={[]} {...props} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('PhoneSchedule', () => {
  const at = (id: string, start: number, duration: number) => ({ task: make(id, { dueTime: start, durationMinutes: duration }), start, duration });
  const day = [at('Gutters', 9 * 60 + 15, 30), at('Roadmap', 10 * 60, 60), at('Oven', 14 * 60, 60), at('Debrief', 15 * 60 + 15, 30), at('Focus', 15 * 60 + 30, 45), at('Call', 17 * 60, 30)];

  it('folds what is over, marks what runs now and shows the next two', () => {
    render(<PhoneSchedule timed={day} lists={new Map()} onOpen={vi.fn()} onToggle={vi.fn()} />);
    const rows = screen.getAllByTestId('schedule-row');
    expect(rows.map((row) => row.textContent)).toEqual([expect.stringContaining('NowOven'), expect.stringContaining('15:15Debrief'), expect.stringContaining('15:30Focus')]);
    expect(screen.getByRole('button', { name: '2 earlier' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '1 more later' }));
    expect(screen.getAllByTestId('schedule-row')).toHaveLength(4);
    fireEvent.click(screen.getByRole('button', { name: '2 earlier' }));
    expect(screen.getAllByTestId('schedule-row')).toHaveLength(6);
  });

  it('draws nothing on a day with no timed task', () => {
    const { container } = render(<PhoneSchedule timed={[]} lists={new Map()} onOpen={vi.fn()} onToggle={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('TaskMeta', () => {
  it('leaves out the day the group already names, keeping the time, and never spells the priority', () => {
    render(<TaskMeta task={make('Standup', { dueTime: 8 * 60, priority: 'High' })} sameDay />);
    expect(screen.queryByTestId('due-badge')).toBeNull();
    expect(screen.getByTitle('Time')).toHaveTextContent('08:00');
    expect(screen.queryByText('High')).toBeNull();
  });

  it('marks only an overdue date in coral', () => {
    render(
      <>
        <TaskMeta task={make('today', { dueTime: 9 * 60 })} />
        <TaskMeta task={make('late', { dueDate: '2026-12-06' })} />
      </>,
    );
    const [today, late] = screen.getAllByTestId('due-badge');
    expect(today?.className).not.toContain('coral');
    expect(late?.className).toContain('coral-ink');
  });
});
