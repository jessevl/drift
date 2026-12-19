/**
 * @file MenuList.test.tsx
 * @description Tests the menu list rows that keep the menu open: the segmented control (one option pressed, picking calls back; a short label has a spoken name), the switch row, and the checkbox rows of options that can be on together.
 * Used by: Vitest.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MenuList } from './MenuList';

describe('MenuList segments', () => {
  it('shows the options as radios, presses the current one and reports a pick without closing', () => {
    const onPick = vi.fn();
    const onDone = vi.fn();
    render(
      <MenuList
        onDone={onDone}
        entries={[{ id: 'dir', label: 'Direction', onSelect: vi.fn(), segments: { value: 'desc', options: [{ id: 'asc', label: 'Oldest first' }, { id: 'desc', label: 'Newest first' }], onPick } }]}
      />,
    );
    expect(screen.getByRole('group', { name: 'Direction' })).toBeInTheDocument();
    expect(screen.getByRole('menuitemradio', { name: 'Newest first' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('menuitemradio', { name: 'Oldest first' })).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Oldest first' }));
    expect(onPick).toHaveBeenCalledWith('asc');
    expect(onDone).not.toHaveBeenCalled();
  });
});

describe('MenuList toggle', () => {
  it('is a checkbox row that runs the entry and keeps the menu open', () => {
    const onSelect = vi.fn();
    const onDone = vi.fn();
    render(<MenuList onDone={onDone} entries={[{ id: 'f', label: 'Folders first', onSelect, toggle: { on: true } }]} />);
    const row = screen.getByRole('menuitemcheckbox', { name: 'Folders first' });
    expect(row).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(row);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
  });
});

describe('MenuList multi', () => {
  it('draws options that can be on together as checkboxes and keeps the menu open after a pick', () => {
    const onSelect = vi.fn();
    const onDone = vi.fn();
    render(
      <MenuList
        onDone={onDone}
        entries={[
          { id: 'p1', label: 'p1', multi: true, checked: true, onSelect },
          { id: 'p2', label: 'p2', multi: true, onSelect },
        ]}
      />,
    );
    expect(screen.getByRole('menuitemcheckbox', { name: 'p1' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('menuitemcheckbox', { name: 'p2' })).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'p2' }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
  });

  it('names a short segment by its spoken name', () => {
    render(<MenuList onDone={vi.fn()} entries={[{ id: 'd', label: 'Weekly on', onSelect: vi.fn(), segments: { value: '2', options: [{ id: '2', label: 'T', name: 'Tuesday' }], onPick: vi.fn() } }]} />);
    expect(screen.getByRole('menuitemradio', { name: 'Tuesday' })).toHaveTextContent('T');
  });
});
