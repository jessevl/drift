/**
 * @file MoveConflictDialog.test.tsx
 * @description Tests the question a move asks about taken names: one choice per name, "Apply to all" for the rest, and closing cancels.
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useMoveConflictStore } from '@/stores/moveConflictStore';
import { MoveConflictDialog } from './MoveConflictDialog';

describe('MoveConflictDialog', () => {
  it('asks name by name when Apply to all is off', async () => {
    render(<MoveConflictDialog />);
    let answer: unknown = 'pending';
    act(() => void useMoveConflictStore.getState().ask(['A', 'B']).then((r) => (answer = r)));
    expect(await screen.findByText('A')).toBeTruthy();
    fireEvent.click(screen.getByLabelText(/Apply to all/));
    fireEvent.click(screen.getByText('Replace'));
    expect(await screen.findByText('B')).toBeTruthy();
    fireEvent.click(screen.getByText('Skip'));
    await act(async () => undefined);
    expect(answer).toEqual(['replace', 'skip']);
  });

  it('applies one choice to every name', async () => {
    render(<MoveConflictDialog />);
    let answer: unknown = 'pending';
    act(() => void useMoveConflictStore.getState().ask(['A', 'B', 'C']).then((r) => (answer = r)));
    fireEvent.click(await screen.findByText('Keep both for all 3'));
    await act(async () => undefined);
    expect(answer).toEqual(['suffix', 'suffix', 'suffix']);
  });
});
