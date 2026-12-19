/**
 * @file RecurrencePanel.test.tsx
 * @description Tests the repeat menu's weekdays: the one-letter chips under Weekly and the day circles of Custom each carry the day's full name as their tooltip and their accessible name, and both read Monday first.
 * Used by: Vitest.
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { RecurrencePanel } from './RecurrencePanel';

const WEEK = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

describe('RecurrencePanel weekdays', () => {
  it('names the two T and two S chips under Weekly on hover and to screen readers', () => {
    render(<RecurrencePanel value={undefined} onChange={vi.fn()} anchorDate="2026-12-15" onClose={vi.fn()} />);
    const chips = within(screen.getByRole('group', { name: 'Weekly on' })).getAllByRole('menuitemradio');
    expect(chips.map((chip) => chip.textContent)).toEqual(['M', 'T', 'W', 'T', 'F', 'S', 'S']);
    expect(chips.map((chip) => chip.getAttribute('title'))).toEqual(WEEK);
    expect(chips.map((chip) => chip.getAttribute('aria-label'))).toEqual(WEEK);
  });

  it("names Custom's day circles in full, Monday first", () => {
    render(<RecurrencePanel value={{ type: 'weekly', interval: 2, weekDays: [2], endType: 'never', anchorDate: '2026-12-15', completedCount: 0 }} onChange={vi.fn()} anchorDate="2026-12-15" onClose={vi.fn()} />);
    fireEvent.click(screen.getByText('Custom…'));
    const circles = within(screen.getByRole('group', { name: 'On these days' })).getAllByRole('button');
    expect(circles.map((circle) => circle.textContent)).toEqual(['M', 'T', 'W', 'T', 'F', 'S', 'S']);
    expect(circles.map((circle) => circle.getAttribute('title'))).toEqual(WEEK);
    expect(circles.map((circle) => circle.getAttribute('aria-label'))).toEqual(WEEK);
    expect(screen.getByRole('button', { name: 'Tuesday' })).toHaveAttribute('aria-pressed', 'true');
  });
});
