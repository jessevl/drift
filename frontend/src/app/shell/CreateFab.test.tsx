/**
 * @file CreateFab.test.tsx
 * @description The phone's + button: a tap opens the create sheet (on Tasks it starts a task at once), a long press adds the last thing again in the same place, or opens the sheet when there is nothing to repeat, and the click that ends the long press does nothing more.
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCreateSheetStore } from '@/stores/createSheetStore';

const create = vi.hoisted(() => ({ run: vi.fn(), runAgain: vi.fn(() => false), view: 'pages' }));
vi.mock('./useCreate', () => ({ useCreate: () => create }));

const { CreateFab } = await import('./CreateFab');

beforeEach(() => {
  create.view = 'pages';
  create.run.mockReset();
  create.runAgain.mockReset().mockReturnValue(false);
  useCreateSheetStore.getState().hide();
});
afterEach(() => vi.useRealTimers());

function longPress(button: HTMLElement) {
  vi.useFakeTimers();
  fireEvent.touchStart(button, { touches: [{ clientX: 5, clientY: 5 }] });
  act(() => vi.advanceTimersByTime(600));
  fireEvent.touchEnd(button);
  fireEvent.click(button);
}

describe('CreateFab', () => {
  it('opens the create sheet on a tap', () => {
    render(<CreateFab />);
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(useCreateSheetStore.getState().open).toBe(true);
    expect(screen.getByRole('button', { name: 'Add' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('starts a task at once on Tasks', () => {
    create.view = 'tasks';
    render(<CreateFab />);
    fireEvent.click(screen.getByRole('button', { name: 'New task' }));
    expect(create.run).toHaveBeenCalledWith(expect.objectContaining({ type: 'task' }));
    expect(useCreateSheetStore.getState().open).toBe(false);
  });

  it('adds again on a long press, without opening the sheet', () => {
    create.runAgain.mockReturnValue(true);
    render(<CreateFab />);
    longPress(screen.getByRole('button', { name: 'Add' }));
    expect(create.runAgain).toHaveBeenCalledTimes(1);
    expect(useCreateSheetStore.getState().open).toBe(false);
  });

  it('opens the sheet on a long press when there is nothing to repeat', () => {
    render(<CreateFab />);
    longPress(screen.getByRole('button', { name: 'Add' }));
    expect(useCreateSheetStore.getState().open).toBe(true);
  });
});
