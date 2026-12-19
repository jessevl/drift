/**
 * @file useTaskDraft.test.ts
 * @description The text draft of the open task when somebody else edits the same task: an untouched field follows, a field being typed in keeps the reader's text and reports a conflict, and neither version is written until the reader chooses.
 * Used by: Vitest.
 */
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from './types';

const updateTask = vi.fn();
vi.mock('@/stores/tasksStore', () => ({ useTasksStore: { getState: () => ({ updateTask }) } }));
const { useTaskDraft } = await import('./useTaskDraft');

const task = (title: string, description?: string): Task => ({ id: 't1', title, description, completed: false, list: 'l', workspace: 'w' }) as Task;

beforeEach(() => {
  vi.useFakeTimers();
  updateTask.mockClear();
});

describe('useTaskDraft with another person editing', () => {
  it('shows the other edit at once when the reader has not touched the field', () => {
    const { result, rerender } = renderHook(({ t }) => useTaskDraft(t), { initialProps: { t: task('Offline lemons') } });
    rerender({ t: task('Offline lemons (sam)') });
    expect(result.current.title).toBe('Offline lemons (sam)');
    expect(result.current.conflicts.title).toBe(false);
  });

  it('keeps the reader\'s text, reports a conflict and does not save over the other edit', () => {
    const { result, rerender } = renderHook(({ t }) => useTaskDraft(t), { initialProps: { t: task('Offline lemons') } });
    act(() => result.current.setTitle('Offline lemons and limes'));
    rerender({ t: task('Offline lemons (sam)') });
    expect(result.current.title).toBe('Offline lemons and limes');
    expect(result.current.conflicts.title).toBe(true);
    act(() => void vi.advanceTimersByTime(2000));
    expect(updateTask).not.toHaveBeenCalled();
  });

  it('"Keep mine" saves the reader\'s text; "Use theirs" takes the other', () => {
    const { result, rerender } = renderHook(({ t }) => useTaskDraft(t), { initialProps: { t: task('A') } });
    act(() => result.current.setTitle('Mine'));
    rerender({ t: task('Theirs') });
    act(() => result.current.keepMine('title'));
    expect(result.current.conflicts.title).toBe(false);
    act(() => void vi.advanceTimersByTime(700));
    expect(updateTask).toHaveBeenCalledWith('t1', { title: 'Mine' });

    const second = renderHook(({ t }) => useTaskDraft(t), { initialProps: { t: task('A') } });
    act(() => second.result.current.setTitle('Mine'));
    second.rerender({ t: task('Theirs') });
    act(() => second.result.current.takeTheirs('title'));
    expect(second.result.current.title).toBe('Theirs');
    expect(second.result.current.conflicts.title).toBe(false);
  });

  it('is not a conflict when the reader\'s own save comes back', () => {
    const { result, rerender } = renderHook(({ t }) => useTaskDraft(t), { initialProps: { t: task('A') } });
    act(() => result.current.setTitle('B'));
    rerender({ t: task('B') });
    expect(result.current.conflicts.title).toBe(false);
    expect(result.current.title).toBe('B');
  });
});
