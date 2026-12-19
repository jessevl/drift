/**
 * @file FocusTimer.test.tsx
 * @description Tests the Start focus pill (starts on the task open in the panel or the first due one, shows the time while running), the host that ticks once a second and shows the full-screen timer, and the timer's controls: the task and its subtasks, Mark done, +5 min, Next up, the break and the top line.
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTodayISO } from '@/lib/dateUtils';
import { makeItem } from '@/test-utils/items';
import { useItemsStore } from '@/stores/itemsStore';
import { DEFAULT_POMODORO_SETTINGS, usePomodoroStore } from '@/stores/pomodoroStore';
import { useTaskUiStore } from '@/stores/taskUiStore';
import { useTasksStore } from '@/stores/tasksStore';
import { FocusHost } from './FocusHost';
import { FocusPill } from './FocusPill';

vi.mock('@frameer/shell/useShellMode', () => ({ useIsMobile: () => false }));
vi.mock('@frameer/hooks/useMobileDetection', () => ({ useIsTouch: () => false }));

beforeEach(() => {
  vi.useFakeTimers();
  usePomodoroStore.setState({ settings: DEFAULT_POMODORO_SETTINGS });
  usePomodoroStore.getState().resetTimer();
  usePomodoroStore.getState().exitImmersive();
  usePomodoroStore.getState().clearFocusTask();
  useTaskUiStore.getState().selectTask(null);
  useItemsStore.getState().reset();
  useItemsStore.getState().applyBulkLoad([makeItem({ id: 'tasks-folder', type: 'folder', name: 'Tasks', system: 'tasks' }), makeItem({ id: 'list', type: 'tasks', name: 'Plan.dtasks', parent: 'tasks-folder' })]);
  useTasksStore.getState().reset();
  useTasksStore.getState().applyBulkLoad([{ id: 't1', workspace: 'w', list: 'list', title: 'Call plumber', dueDate: getTodayISO(), completed: false, created: '', updated: '' }] as never);
});

afterEach(() => vi.useRealTimers());

describe('Start focus', () => {
  it('is a quiet secondary pill matching the New task button (32 px, round, 13/500), leaving coral to New task', () => {
    render(<FocusPill />);
    const button = screen.getByRole('button', { name: 'Start focus' });
    expect(button).toHaveClass('md:h-8', 'rounded-full', 'text-[13px]', 'font-medium');
    expect(button.className).not.toContain('bg-[var(--coral');
    expect(button.className).not.toContain('button-primary');
  });

  it('starts the timer on the first task due today and opens the full-screen timer', () => {
    render(
      <>
        <FocusPill />
        <FocusHost />
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Start focus' }));
    expect(usePomodoroStore.getState()).toMatchObject({ status: 'running', focusTaskId: 't1', focusTaskTitle: 'Call plumber', isImmersive: true });
    expect(screen.getByRole('dialog', { name: 'Focus timer' })).toBeInTheDocument();
    expect(screen.getByRole('timer')).toHaveTextContent('25:00');
  });

  it('starts on the task open in the side panel when there is one', () => {
    useTasksStore.getState().applyBulkLoad([
      { id: 't1', workspace: 'w', list: 'list', title: 'Call plumber', dueDate: getTodayISO(), completed: false, created: '', updated: '' },
      { id: 't9', workspace: 'w', list: 'list', title: 'Write report', completed: false, created: '', updated: '' },
    ] as never);
    useTaskUiStore.getState().selectTask('t9');
    render(<FocusPill />);
    fireEvent.click(screen.getByRole('button', { name: 'Start focus' }));
    expect(usePomodoroStore.getState().focusTaskId).toBe('t9');
  });

  it('ticks once a second while running, also after leaving full screen, and the pill shows the time left', () => {
    render(
      <>
        <FocusPill />
        <FocusHost />
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Start focus' }));
    act(() => void vi.advanceTimersByTime(3000));
    expect(screen.getByRole('timer')).toHaveTextContent('24:57');
    fireEvent.click(screen.getByRole('button', { name: 'Exit focus' }));
    expect(screen.queryByRole('dialog', { name: 'Focus timer' })).toBeNull();
    act(() => void vi.advanceTimersByTime(2000));
    expect(screen.getByRole('button', { name: 'Open the focus timer, 24:55 left' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Open the focus timer/ }));
    expect(screen.getByRole('dialog', { name: 'Focus timer' })).toBeInTheDocument();
  });
});

describe('FocusTimer', () => {
  function open() {
    render(<FocusHost />);
    act(() => usePomodoroStore.getState().startTimer());
  }

  /** Two tasks due: the first has subtasks, the second is overdue and estimates ten minutes. */
  function twoTasks() {
    useTasksStore.getState().applyBulkLoad([
      {
        id: 't1',
        workspace: 'w',
        list: 'list',
        title: 'Call plumber',
        dueDate: getTodayISO(),
        completed: false,
        subtasks: [
          { id: 's1', title: 'Find the number', completed: true },
          { id: 's2', title: 'Send photos', completed: false },
        ],
        created: '',
        updated: '',
      },
      { id: 't2', workspace: 'w', list: 'list', title: 'Send deposit', dueDate: '2000-01-01', durationMinutes: 10, completed: false, created: '', updated: '' },
    ] as never);
  }

  it('pauses and resumes from its button and with the space bar, and leaves with Escape', () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(usePomodoroStore.getState().status).toBe('paused');
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    expect(usePomodoroStore.getState().status).toBe('running');
    fireEvent.keyDown(window, { code: 'Space', key: ' ' });
    expect(usePomodoroStore.getState().status).toBe('paused');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Focus timer' })).toBeNull();
    // Escape only leaves: the session is still there for the bar's pill.
    expect(usePomodoroStore.getState().status).toBe('paused');
  });

  it('shows the task in focus with its subtasks as chips that tick, and Next up under it', () => {
    twoTasks();
    open();
    act(() => usePomodoroStore.getState().setFocusTask('t1', 'Call plumber'));
    expect(screen.getByTestId('focus-task')).toHaveTextContent('Call plumber');
    const found = screen.getByRole('button', { name: 'Find the number' });
    const photos = screen.getByRole('button', { name: 'Send photos' });
    expect(found).toHaveAttribute('aria-pressed', 'true');
    expect(photos).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(photos);
    expect(useTasksStore.getState().tasksById.t1?.subtasks?.map((x) => x.completed)).toEqual([true, true]);
    const next = screen.getByRole('region', { name: 'Next up' });
    expect(next).toHaveTextContent('Send deposit');
    expect(next).toHaveTextContent('Overdue · 10m estimate');
  });

  it('marks the task done and moves on to the next one that is due', () => {
    twoTasks();
    open();
    act(() => usePomodoroStore.getState().setFocusTask('t1', 'Call plumber'));
    fireEvent.click(screen.getByRole('button', { name: 'Mark done' }));
    expect(useTasksStore.getState().tasksById.t1?.completed).toBe(true);
    expect(usePomodoroStore.getState()).toMatchObject({ focusTaskId: 't2', focusTaskTitle: 'Send deposit' });
    expect(screen.getByTestId('focus-task')).toHaveTextContent('Send deposit');
    // Done with the last one: nothing in focus, nothing next.
    fireEvent.click(screen.getByRole('button', { name: 'Mark done' }));
    expect(usePomodoroStore.getState().focusTaskId).toBeNull();
    expect(screen.queryByRole('region', { name: 'Next up' })).toBeNull();
  });

  it('switches to the Next up task when it is chosen', () => {
    twoTasks();
    open();
    act(() => usePomodoroStore.getState().setFocusTask('t1', 'Call plumber'));
    fireEvent.click(screen.getByRole('button', { name: 'Focus on Send deposit' }));
    expect(usePomodoroStore.getState().focusTaskId).toBe('t2');
  });

  it('adds five minutes to the ring and to "of N minutes"', () => {
    open();
    expect(screen.getByText('of 25 minutes')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '+5 min' }));
    expect(screen.getByText('of 30 minutes')).toBeInTheDocument();
    expect(screen.getByRole('timer')).toHaveTextContent('30:00');
  });

  it('names the list and the session on the top line, and End session stops and leaves', () => {
    open();
    act(() => usePomodoroStore.getState().setFocusTask('t1', 'Call plumber'));
    const bar = screen.getByRole('toolbar', { name: 'Focus session' });
    expect(bar).toHaveTextContent('Focus · Plan · session 1 of 4');
    fireEvent.click(screen.getByRole('button', { name: 'End session' }));
    expect(usePomodoroStore.getState()).toMatchObject({ status: 'idle', isImmersive: false });
    expect(screen.queryByRole('dialog', { name: 'Focus timer' })).toBeNull();
  });

  it('shows the break instead of the task, and Skip break goes back to work', () => {
    open();
    act(() => usePomodoroStore.getState().setFocusTask('t1', 'Call plumber'));
    act(() => usePomodoroStore.getState().skipPhase());
    expect(usePomodoroStore.getState()).toMatchObject({ phase: 'break', sessionsCompleted: 1 });
    expect(screen.getByTestId('focus-task')).toHaveTextContent('Short break');
    expect(screen.queryByRole('button', { name: 'Mark done' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Skip break' }));
    expect(usePomodoroStore.getState().phase).toBe('work');
    expect(screen.getByTestId('focus-task')).toHaveTextContent('Call plumber');
  });
});
