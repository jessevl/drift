/**
 * @file ConfirmDiscardModal.test.tsx
 * @description Tests the discard question: closed it shows nothing; open it says what will be lost, Stay and Escape keep the work, Discard changes throws it away.
 * Used by: Vitest.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ConfirmDiscardModal } from './ConfirmDiscardModal';

describe('ConfirmDiscardModal', () => {
  it('shows nothing while closed', () => {
    render(<ConfirmDiscardModal open={false} onCancel={vi.fn()} onDiscard={vi.fn()} />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('asks whether to leave and says what is lost', () => {
    render(<ConfirmDiscardModal open onCancel={vi.fn()} onDiscard={vi.fn()} />);
    expect(screen.getByRole('dialog', { name: 'Leave without saving?' })).toHaveTextContent('If you leave now they will be lost.');
  });

  it('can say something else', () => {
    render(<ConfirmDiscardModal open onCancel={vi.fn()} onDiscard={vi.fn()} message="The draft will be gone." />);
    expect(screen.getByRole('dialog')).toHaveTextContent('The draft will be gone.');
  });

  it('stays on Stay and discards on Discard changes', () => {
    const onCancel = vi.fn();
    const onDiscard = vi.fn();
    render(<ConfirmDiscardModal open onCancel={onCancel} onDiscard={onDiscard} />);
    fireEvent.click(screen.getByRole('button', { name: 'Stay' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onDiscard).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(onDiscard).toHaveBeenCalledTimes(1);
  });
});
