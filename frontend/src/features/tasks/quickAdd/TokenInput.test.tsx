/**
 * @file TokenInput.test.tsx
 * @description Tests the suggestion list of the quick-add field: Enter adds the task unless the arrows moved into the list, Tab accepts, and a space after the token closes the list.
 * Used by: Vitest.
 */
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TokenInput } from './TokenInput';

const lists = [{ id: 'h', name: 'Household' }];

function Field({ start, onSubmit }: { start: string; onSubmit: () => void }) {
  const [value, setValue] = useState(start);
  return <TokenInput value={value} onValueChange={setValue} onSubmit={onSubmit} lists={lists} tags={['phone']} placeholder="Add" label="New task" />;
}

describe('TokenInput', () => {
  it('submits on Enter after a #list token without accepting the suggestion', () => {
    const onSubmit = vi.fn();
    render(<Field start="" onSubmit={onSubmit} />);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'Call the dentist #hou', selectionStart: 21 } });
    expect(screen.getByRole('listbox')).toBeTruthy();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('accepts the suggestion on Enter once the arrows moved into the list, and on Tab', () => {
    const onSubmit = vi.fn();
    render(<Field start="" onSubmit={onSubmit} />);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: '#hou', selectionStart: 4 } });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onSubmit).not.toHaveBeenCalled();
    expect((input as HTMLInputElement).value).toContain('#household');
    fireEvent.change(input, { target: { value: '+ph', selectionStart: 3 } });
    fireEvent.keyDown(input, { key: 'Tab' });
    expect((input as HTMLInputElement).value).toContain('+phone');
  });

  it('closes the list after a space', () => {
    render(<Field start="" onSubmit={vi.fn()} />);
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: '#hou ', selectionStart: 5 } });
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});
