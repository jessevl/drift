/**
 * @file TaskDialogs.test.tsx
 * @description The task create dialog on a phone: a bottom sheet (not a centred modal) with the task form, Create task and Cancel, and "Something else" that trades it for the create sheet.
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useCreateSheetStore } from '@/stores/createSheetStore';
import { useTaskUiStore } from '@/stores/taskUiStore';

vi.mock('@frameer/shell/useShellMode', async (original) => ({ ...(await original<typeof import('@frameer/shell/useShellMode')>()), useIsMobile: () => true }));
vi.mock('@/app/useKeyboardInset', () => ({ useKeyboardInset: () => ({ isKeyboardOpen: false, bottomInset: 0 }) }));
vi.mock('./AddTaskForm', () => ({ AddTaskForm: () => <form id="add-task-form" aria-label="Task form" /> }));

const { TaskDialogs } = await import('./TaskDialogs');

beforeEach(() => {
  useTaskUiStore.getState().closeCreate();
  useCreateSheetStore.getState().hide();
});

describe('TaskDialogs on a phone', () => {
  it('opens the create form as a bottom sheet', () => {
    render(<TaskDialogs />);
    act(() => useTaskUiStore.getState().openCreate());
    expect(screen.getByTestId('menu-sheet')).toHaveAccessibleName('New task');
    expect(screen.getByRole('form', { name: 'Task form' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create task' })).toHaveAttribute('form', 'add-task-form');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(useTaskUiStore.getState().create).toBeNull();
  });

  it('trades the task form for the create sheet on Something else', () => {
    render(<TaskDialogs />);
    act(() => useTaskUiStore.getState().openCreate());
    fireEvent.click(screen.getByRole('button', { name: 'Something else' }));
    expect(useTaskUiStore.getState().create).toBeNull();
    expect(useCreateSheetStore.getState().open).toBe(true);
  });
});
