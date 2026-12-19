/**
 * @file Segmented.test.tsx
 * @description The segmented control: a labelled radio group with one tab stop; a click or the arrow keys (wrapping), Home and End choose.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { Segmented } from './Segmented';

function Harness() {
  const [v, setV] = useState<'color' | 'vivid' | 'mono'>('color');
  return (
    <Segmented
      label="Profile"
      options={[
        { id: 'color', label: 'Color' },
        { id: 'vivid', label: 'Vivid' },
        { id: 'mono', label: 'B&W' },
      ]}
      value={v}
      onChange={setV}
    />
  );
}

describe('Segmented', () => {
  it('is a radio group with one tab stop', () => {
    render(<Harness />);
    expect(screen.getByRole('radiogroup', { name: 'Profile' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Color' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getAllByRole('radio').map((r) => r.tabIndex)).toEqual([0, -1, -1]);
  });

  it('chooses with a click and moves with the keys', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('radio', { name: 'Vivid' }));
    expect(screen.getByRole('radio', { name: 'Vivid' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.keyDown(screen.getByRole('radio', { name: 'Vivid' }), { key: 'ArrowRight' });
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'B&W' }));
    fireEvent.keyDown(screen.getByRole('radio', { name: 'B&W' }), { key: 'ArrowRight' });
    expect(screen.getByRole('radio', { name: 'Color' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.keyDown(screen.getByRole('radio', { name: 'Color' }), { key: 'End' });
    expect(screen.getByRole('radio', { name: 'B&W' })).toHaveAttribute('aria-checked', 'true');
  });
});
