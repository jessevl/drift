/**
 * @file dateEditor.test.tsx
 * @description The grid's date editor: the End date checkbox makes a range, Enter and focus leaving the panel save, Escape cancels, an untouched cell is not written, and a click on another cell (unmount) saves.
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { FieldDef } from '@/items/bases/types';
import { CellEditor } from './CellEditor';

const due: FieldDef = { id: 'f_due', name: 'Due', type: 'date', config: {} };

function open(value: string | { start: string; end: string } | null) {
  const onCommit = vi.fn();
  const onCancel = vi.fn();
  const view = render(<CellEditor field={due} value={value} onCommit={onCommit} onCancel={onCancel} />);
  return { onCommit, onCancel, view };
}

describe('the date editor', () => {
  it('opens with the start focused and the End date off for a single date', async () => {
    open('2026-03-01');
    const start = await screen.findByLabelText('Due');
    expect(start).toHaveFocus();
    expect(screen.getByRole('checkbox', { name: 'End date' })).not.toBeChecked();
  });

  it('makes a range with the End date checkbox and saves it on Enter', async () => {
    const { onCommit } = open('2026-03-01');
    await screen.findByLabelText('Due');
    fireEvent.click(screen.getByRole('checkbox', { name: 'End date' }));
    fireEvent.change(screen.getByLabelText('Due, end'), { target: { value: '2026-03-05' } });
    fireEvent.keyDown(screen.getByLabelText('Due, start'), { key: 'Enter' });
    expect(onCommit).toHaveBeenCalledWith({ start: '2026-03-01', end: '2026-03-05' });
  });

  it('shows a range with the checkbox on, and turning it off makes a single date', async () => {
    const { onCommit } = open({ start: '2026-03-01', end: '2026-03-05' });
    await screen.findByLabelText('Due, start');
    expect(screen.getByRole('checkbox', { name: 'End date' })).toBeChecked();
    fireEvent.click(screen.getByRole('checkbox', { name: 'End date' }));
    fireEvent.keyDown(screen.getByLabelText('Due'), { key: 'Enter' });
    expect(onCommit).toHaveBeenCalledWith('2026-03-01');
  });

  it('cancels on Escape and writes nothing when nothing changed', async () => {
    const { onCommit, onCancel } = open('2026-03-01');
    await screen.findByLabelText('Due');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('cancels on Escape even after a change', async () => {
    const { onCommit, onCancel } = open('2026-03-01');
    fireEvent.change(await screen.findByLabelText('Due'), { target: { value: '2026-04-01' } });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it('saves when focus leaves the panel but not when it moves between the inputs', async () => {
    const { onCommit } = open('2026-03-01');
    const start = await screen.findByLabelText('Due');
    fireEvent.change(start, { target: { value: '2026-04-01' } });
    fireEvent.blur(start, { relatedTarget: screen.getByRole('checkbox', { name: 'End date' }) });
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.blur(start, { relatedTarget: document.body });
    expect(onCommit).toHaveBeenCalledWith('2026-04-01');
  });

  it('saves a change when another cell is clicked (the editor unmounts)', async () => {
    const { onCommit, view } = open(null);
    fireEvent.change(await screen.findByLabelText('Due'), { target: { value: '2026-05-06' } });
    view.unmount();
    expect(onCommit).toHaveBeenCalledWith('2026-05-06');
  });
});
