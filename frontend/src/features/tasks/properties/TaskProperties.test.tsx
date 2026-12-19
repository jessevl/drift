/**
 * @file TaskProperties.test.tsx
 * @description Tests the pill layout of the task properties: the day and the time of day are one "Today 10:00" pill, an unset time or length is a dashed chip, and Backspace on a pill clears it.
 * Used by: Vitest.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { getTodayISO } from '@/lib/dateUtils';
import { TaskProperties, type PropertyValues } from './TaskProperties';

vi.mock('../useWorkspaceMembers', () => ({ useWorkspaceMembers: () => new Map() }));

const base: PropertyValues = { list: 'l' };
const chips = () => [...screen.getByTestId('task-add-chips').querySelectorAll('button')].map((b) => b.textContent);

describe('TaskProperties pills', () => {
  it('joins the day and the time into one pill and offers the length as a chip', () => {
    render(<TaskProperties values={{ ...base, dueDate: getTodayISO(), dueTime: 600 }} onChange={vi.fn()} />);
    expect(screen.getByRole('button', { name: /^Due/ })).toHaveTextContent('Today 10:00');
    expect(chips()).not.toContain('Add time');
    expect(chips()).toContain('Add duration');
    expect(chips()).toContain('Add tag');
  });

  it('offers "Add due date" and "Add time" while neither is set, and "Add repeat" works without a date', () => {
    render(<TaskProperties values={base} onChange={vi.fn()} />);
    expect(chips()).toEqual(expect.arrayContaining(['Add due date', 'Add time', 'Add duration', 'Add priority', 'Add tag', 'Add repeat', 'Add assignee']));
    expect(screen.getByRole('button', { name: 'Add repeat' })).toBeEnabled();
  });

  it('giving a repeat to a task with no date gives it its first day', () => {
    const onChange = vi.fn();
    render(<TaskProperties values={base} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add repeat' }));
    fireEvent.click(screen.getByText('Daily'));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ dueDate: getTodayISO(), recurrence: expect.objectContaining({ type: 'daily', anchorDate: getTodayISO() }) }));
  });

  it('names the weekday of Weekly and lets another day be picked with one tap on its chip, which gives the task that day', () => {
    const onChange = vi.fn();
    // 2026-12-11 is a Friday.
    render(<TaskProperties values={{ ...base, dueDate: '2026-12-11' }} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add repeat' }));
    expect(screen.getByText('Weekly on Friday')).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('group', { name: 'Weekly on' })).getByRole('menuitemradio', { name: 'Tuesday' }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ dueDate: '2026-12-15', recurrence: expect.objectContaining({ type: 'weekly', weekDays: [2], anchorDate: '2026-12-15' }) }));
  });

  it('picking a weekday for a task with no date gives it the next such day', () => {
    const onChange = vi.fn();
    render(<TaskProperties values={base} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add repeat' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Weekly on' })).getByRole('menuitemradio', { name: 'Tuesday' }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ recurrence: expect.objectContaining({ weekDays: [2] }), dueDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) }));
  });

  it('clears the due date, and with it the time, on Backspace', () => {
    const onChange = vi.fn();
    render(<TaskProperties values={{ ...base, dueDate: getTodayISO(), dueTime: 600 }} onChange={onChange} />);
    fireEvent.keyDown(screen.getByRole('button', { name: /^Due/ }), { key: 'Backspace' });
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ dueDate: undefined, dueTime: undefined }));
  });

  it('shows the length as its own pill', () => {
    render(<TaskProperties values={{ ...base, dueDate: getTodayISO(), dueTime: 600, durationMinutes: 90 }} onChange={vi.fn()} />);
    expect(screen.getByRole('button', { name: /^Duration/ })).toHaveTextContent('1h 30m');
    expect(chips()).not.toContain('Add duration');
  });
});
