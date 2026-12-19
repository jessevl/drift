/**
 * @file PropertyPills.test.tsx
 * @description Tests the task panel's pill row: set properties are pills in the design's order, every empty one is a dashed "Add ..." chip that opens its own picker, and Backspace on a pill clears it.
 * Used by: Vitest.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PropertyPills, type FieldSpec } from './PropertyPills';

const field = (key: string, label: string, value?: string): FieldSpec => ({
  key,
  icon: null,
  label,
  ...(value === undefined ? {} : { value }),
  panelLabel: `Choose ${label}`,
  content: () => <p>{label} picker</p>,
});

describe('PropertyPills', () => {
  const fields = [field('list', 'List', 'Inbox'), field('due', 'Due', 'Today'), field('priority', 'Priority'), field('assignee', 'Assignee'), field('tags', 'Tags')];

  it('draws the set properties as pills, in the fixed order, and the empty ones as dashed chips in their own row', () => {
    render(<PropertyPills fields={fields} />);
    const pills = screen.getByTestId('task-pills').querySelectorAll(':scope > div:first-child button');
    expect([...pills].map((pill) => pill.textContent)).toEqual(['List: Inbox', 'Due: Today']);
    const chips = screen.getByTestId('task-add-chips').querySelectorAll('button');
    expect([...chips].map((chip) => chip.textContent)).toEqual(['Add priority', 'Add tags', 'Add assignee']);
    expect(screen.queryByText('None')).toBeNull();
  });

  it('opens the picker of a pill', () => {
    render(<PropertyPills fields={fields} />);
    fireEvent.click(screen.getByRole('button', { name: /^Due/ }));
    expect(screen.getByRole('dialog', { name: 'Choose Due' })).toHaveTextContent('Due picker');
  });

  it('opens the picker of a chip straight away', () => {
    render(<PropertyPills fields={fields} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add assignee' }));
    expect(screen.getByRole('dialog', { name: 'Choose Assignee' })).toBeInTheDocument();
  });

  it('uses the add label a property gives, and leaves a disabled chip alone', () => {
    render(<PropertyPills fields={[{ ...field('due', 'Due'), addLabel: 'Add due date' }, { ...field('repeat', 'Repeat'), disabled: true }]} />);
    expect(screen.getByRole('button', { name: 'Add due date' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Add repeat' })).toBeDisabled();
  });

  it('clears a property with Backspace on its pill, but not one that cannot be cleared', () => {
    const clear = vi.fn();
    render(<PropertyPills fields={[{ ...field('priority', 'Priority', 'High'), clear }, field('list', 'List', 'Inbox')]} />);
    fireEvent.keyDown(screen.getByRole('button', { name: /^List/ }), { key: 'Backspace' });
    expect(clear).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole('button', { name: /^Priority/ }), { key: 'Backspace' });
    expect(clear).toHaveBeenCalledTimes(1);
  });

  it('has no chip row when everything is set', () => {
    render(<PropertyPills fields={[field('due', 'Due', 'Today')]} />);
    expect(screen.queryByTestId('task-add-chips')).toBeNull();
  });
});
