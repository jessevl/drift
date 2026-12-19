/**
 * @file usePressedFeedback.test.tsx
 * @description A touch marks the tappable under it as pressed at once and clears it on release or cancel; a mouse press does not.
 * Used by: Vitest.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { usePressedFeedback } from './usePressedFeedback';

function Probe() {
  usePressedFeedback(true);
  return (
    <div>
      <button type="button">Tap</button>
      <div data-no-press>
        <button type="button">Quiet</button>
      </div>
    </div>
  );
}

const touch = { pointerType: 'touch' } as const;

describe('usePressedFeedback', () => {
  it('presses on touch down and clears on up and on cancel', () => {
    render(<Probe />);
    const button = screen.getByRole('button', { name: 'Tap' });
    fireEvent.pointerDown(button, touch);
    expect(button).toHaveAttribute('data-pressed');
    fireEvent.pointerUp(button, touch);
    expect(button).not.toHaveAttribute('data-pressed');
    fireEvent.pointerDown(button, touch);
    fireEvent.pointerCancel(button, touch);
    expect(button).not.toHaveAttribute('data-pressed');
  });
  it('ignores a mouse and an opted-out element', () => {
    render(<Probe />);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Tap' }), { pointerType: 'mouse' });
    expect(screen.getByRole('button', { name: 'Tap' })).not.toHaveAttribute('data-pressed');
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Quiet' }), touch);
    expect(screen.getByRole('button', { name: 'Quiet' })).not.toHaveAttribute('data-pressed');
  });
});
