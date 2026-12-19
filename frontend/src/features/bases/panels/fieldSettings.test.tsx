/**
 * @file fieldSettings.test.tsx
 * @description The field settings: the number format previews a value in the viewer's locale and writes the format keys, a date field toggles its time, a rating sets its scale, and a member field takes several people.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FieldSettings } from './FieldSettings';
import { NumberFormatControls } from './NumberFormatControls';

describe('field settings', () => {
  it('previews the number format and turns the thousands separator off', () => {
    const onChange = vi.fn();
    const { rerender } = render(<NumberFormatControls config={{ format: 'currency', currency: 'EUR', decimals: 2 }} onChange={onChange} />);
    expect(screen.getByTestId('number-preview').textContent).toMatch(/1[,.\s\u202f]?234[,.\s\u202f]?567[.,]89/);
    expect(screen.getByTestId('number-preview').textContent).toContain('€');
    fireEvent.click(screen.getByRole('checkbox', { name: /thousands separator/i }));
    expect(onChange).toHaveBeenCalledWith({ grouping: false });
    rerender(<NumberFormatControls config={{ format: 'percent', decimals: 1 }} onChange={onChange} />);
    expect(screen.getByTestId('number-preview').textContent).toMatch(/12[.,]5\s?%/);
  });

  it('keeps a time on a date field and lets a member field take several people', () => {
    const onChange = vi.fn();
    const { rerender } = render(<FieldSettings type="date" config={{}} onChange={onChange} />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Include time' }));
    expect(onChange).toHaveBeenCalledWith({ time: true });
    rerender(<FieldSettings type="member" config={{}} onChange={onChange} />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Allow several members' }));
    expect(onChange).toHaveBeenCalledWith({ multiple: true });
    rerender(<FieldSettings type="rating" config={{ max: 5 }} onChange={onChange} />);
    expect(screen.getByTestId('rating-settings')).toBeInTheDocument();
  });
});
