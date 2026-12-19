/**
 * @file useUpcomingDayKeys.test.tsx
 * @description Tests the day stepping of Upcoming: [ and ] move a day, never before today, and are ignored while typing.
 * Used by: Vitest.
 */
import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { steppedDay, useUpcomingDayKeys } from './useUpcomingDayKeys';

function Probe({ current, onStep }: { current: string; onStep: (iso: string) => void }) {
  useUpcomingDayKeys(true, current, '2026-10-14', onStep);
  return <input aria-label="field" />;
}

describe('steppedDay', () => {
  it('steps a day and stops at today', () => {
    expect(steppedDay('2026-10-14', 1, '2026-10-14')).toBe('2026-10-15');
    expect(steppedDay('2026-10-14', -1, '2026-10-14')).toBeNull();
    expect(steppedDay('2026-10-31', 1, '2026-10-14')).toBe('2026-11-01');
  });
});

describe('useUpcomingDayKeys', () => {
  it('steps with ] and [, but not in a field', () => {
    const onStep = vi.fn();
    const { getByLabelText } = render(<Probe current="2026-10-16" onStep={onStep} />);
    fireEvent.keyDown(document.body, { key: ']' });
    fireEvent.keyDown(document.body, { key: '[' });
    // Presses faster than the view follows walk on from the last step.
    expect(onStep.mock.calls).toEqual([['2026-10-17'], ['2026-10-16']]);
    fireEvent.keyDown(getByLabelText('field'), { key: ']' });
    expect(onStep).toHaveBeenCalledTimes(2);
  });
});
