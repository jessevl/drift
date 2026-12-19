/**
 * @file WeekStrip.test.tsx
 * @description Tests the week strip: seven labelled day buttons with their load, dots capped, and a click reporting the day.
 * Used by: Vitest.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { WeekStrip } from './WeekStrip';
import { MAX_LOAD_DOTS, weekLoad } from './weekLoad';

describe('WeekStrip', () => {
  const tasks = Array.from({ length: 8 }, () => ({ dueDate: '2026-10-16', completed: false }));
  const days = weekLoad(tasks, '2026-10-15');

  it('labels each day with its load and caps the dots', () => {
    render(<WeekStrip days={days} todayISO="2026-10-15" selected={null} onSelect={() => undefined} />);
    const group = screen.getByRole('group', { name: 'This week' });
    expect(group.querySelectorAll('button')).toHaveLength(7);
    const friday = screen.getByRole('button', { name: 'Friday 16 October, 8 due' });
    expect(friday.querySelectorAll('span[class*="rounded-full"]')).toHaveLength(MAX_LOAD_DOTS);
    expect(screen.getByRole('button', { name: 'Monday 12 October, 0 due' })).toBeInTheDocument();
  });

  it('reports the chosen day and marks it pressed', () => {
    const onSelect = vi.fn();
    const { rerender } = render(<WeekStrip days={days} todayISO="2026-10-15" selected={null} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole('button', { name: 'Friday 16 October, 8 due' }));
    expect(onSelect).toHaveBeenCalledWith('2026-10-16');
    rerender(<WeekStrip days={days} todayISO="2026-10-15" selected="2026-10-16" onSelect={onSelect} />);
    expect(screen.getByRole('button', { name: 'Friday 16 October, 8 due' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('the big heading names today, then the day the list is at once one is selected', () => {
    const { rerender } = render(<WeekStrip days={days} todayISO="2026-10-15" selected={null} onSelect={() => undefined} />);
    const heading = screen.getByTestId('week-strip').firstElementChild as HTMLElement;
    expect(heading).toHaveTextContent('Thursday15 October');
    rerender(<WeekStrip days={days} todayISO="2026-10-15" selected="2026-10-17" onSelect={() => undefined} />);
    expect(heading).toHaveTextContent('Saturday17 October');
  });
});
