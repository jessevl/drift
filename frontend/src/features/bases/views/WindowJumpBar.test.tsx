/**
 * @file WindowJumpBar.test.tsx
 * @description The jump strip of cards in a windowed base: the range label, going back, and going to a row by number.
 * Used by: Vitest.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { WindowJumpBar } from './WindowJumpBar';

describe('WindowJumpBar', () => {
  it('says which rows are loaded and steps back from the first one', () => {
    const onJump = vi.fn();
    render(<WindowJumpBar windowed={{ start: 400, total: 12000, onJump }} loaded={200} />);
    expect(screen.getByRole('status')).toHaveTextContent('Rows 401 to 600 of 12,000');
    fireEvent.click(screen.getByRole('button', { name: 'Earlier rows' }));
    expect(onJump).toHaveBeenCalledWith(300);
  });

  it('goes to a row by its number, counted from 1 and clamped to the view', () => {
    const onJump = vi.fn();
    render(<WindowJumpBar windowed={{ start: 0, total: 12000, onJump }} loaded={200} />);
    const box = screen.getByLabelText('Go to row number');
    fireEvent.change(box, { target: { value: '9000' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onJump).toHaveBeenLastCalledWith(8999);
    fireEvent.change(box, { target: { value: '99999' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onJump).toHaveBeenLastCalledWith(11999);
    fireEvent.change(box, { target: { value: '0' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onJump).toHaveBeenCalledTimes(2);
  });

  it('disables going back at the top and draws nothing when everything is loaded', () => {
    const { container, rerender } = render(<WindowJumpBar windowed={{ start: 0, total: 12000, onJump: vi.fn() }} loaded={200} />);
    expect(screen.getByRole('button', { name: 'Earlier rows' })).toBeDisabled();
    rerender(<WindowJumpBar windowed={{ start: 0, total: 150, onJump: vi.fn() }} loaded={150} />);
    expect(container).toBeEmptyDOMElement();
  });
});
