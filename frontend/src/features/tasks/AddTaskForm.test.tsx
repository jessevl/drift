/**
 * @file AddTaskForm.test.tsx
 * @description Tests that the create dialog's form uses the same compact property pills and dashed "Add ..." chips as the task panel, with the title field first.
 * Used by: Vitest.
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AddTaskForm } from './AddTaskForm';

vi.mock('./useWorkspaceMembers', () => ({ useWorkspaceMembers: () => new Map() }));

describe('AddTaskForm', () => {
  it('shows the title first, then the pills and the dashed chips of the task panel', () => {
    render(<AddTaskForm defaults={{}} onDone={vi.fn()} />);
    const title = screen.getByRole('combobox', { name: 'Task title' });
    const pills = screen.getByTestId('task-pills');
    expect(title.compareDocumentPosition(pills) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const chips = [...screen.getByTestId('task-add-chips').querySelectorAll('button')].map((b) => b.textContent);
    expect(chips).toEqual(expect.arrayContaining(['Add due date', 'Add priority', 'Add tag']));
  });
});
