/**
 * @file Select.test.tsx
 * @description The Frameer Select as the app uses it: roles and labels, keyboard (arrows, Home/End, type-ahead, Enter, Escape), groups, the check on the selected option, disabled options, and that Escape and clicks in the menu do not reach the panel around it.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Select } from '@frameer/components/ui';

function Harness({ onPick, initial = 'b' }: { onPick?: (v: string) => void; initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <Select
      aria-label="Fruit"
      value={value}
      onChange={(v) => {
        setValue(v);
        onPick?.(v);
      }}
    >
      <Select.Option value="a">Apple</Select.Option>
      <Select.Option value="b">Banana</Select.Option>
      <Select.Option value="c" disabled>Cherry</Select.Option>
      <Select.Group label="Citrus">
        <Select.Option value="l">Lemon</Select.Option>
        <Select.Option value="o" swatch="orange">Orange</Select.Option>
      </Select.Group>
    </Select>
  );
}

const trigger = () => screen.getByRole('combobox', { name: 'Fruit' });

describe('Select', () => {
  it('is a labelled combobox that shows the selected label and opens a listbox', () => {
    render(<Harness />);
    expect(trigger()).toHaveTextContent('Banana');
    expect(trigger()).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(trigger());
    expect(trigger()).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getAllByRole('option')).toHaveLength(5);
    expect(screen.getByRole('group', { name: 'Citrus' })).toBeInTheDocument();
  });

  it('marks the selected option and disabled ones', () => {
    render(<Harness />);
    fireEvent.click(trigger());
    expect(screen.getByRole('option', { name: 'Banana' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('option', { name: 'Apple' })).toHaveAttribute('aria-selected', 'false');
    expect(screen.getByRole('option', { name: 'Cherry' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('picks with the mouse and closes', () => {
    const onPick = vi.fn();
    render(<Harness onPick={onPick} />);
    fireEvent.click(trigger());
    fireEvent.click(screen.getByRole('option', { name: 'Lemon' }));
    expect(onPick).toHaveBeenCalledWith('l');
    expect(trigger()).toHaveTextContent('Lemon');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('does not call onChange for the value it already has, nor for a disabled option', () => {
    const onPick = vi.fn();
    render(<Harness onPick={onPick} />);
    fireEvent.click(trigger());
    fireEvent.click(screen.getByRole('option', { name: 'Banana' }));
    fireEvent.click(trigger());
    fireEvent.click(screen.getByRole('option', { name: 'Cherry' }));
    expect(onPick).not.toHaveBeenCalled();
  });

  it('moves with the arrows, skips disabled options, and Home and End jump', () => {
    const onPick = vi.fn();
    render(<Harness onPick={onPick} />);
    fireEvent.keyDown(trigger(), { key: 'ArrowDown' });
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    fireEvent.keyDown(trigger(), { key: 'ArrowDown' });
    expect(trigger()).toHaveAttribute('aria-activedescendant', expect.stringMatching(/-o3$/));
    fireEvent.keyDown(trigger(), { key: 'End' });
    expect(trigger()).toHaveAttribute('aria-activedescendant', expect.stringMatching(/-o4$/));
    fireEvent.keyDown(trigger(), { key: 'Home' });
    expect(trigger()).toHaveAttribute('aria-activedescendant', expect.stringMatching(/-o0$/));
    fireEvent.keyDown(trigger(), { key: 'Enter' });
    expect(onPick).toHaveBeenCalledWith('a');
  });

  it('jumps to an option by typing its first letters', () => {
    const onPick = vi.fn();
    render(<Harness onPick={onPick} />);
    fireEvent.keyDown(trigger(), { key: 'Enter' });
    fireEvent.keyDown(trigger(), { key: 'o' });
    fireEvent.keyDown(trigger(), { key: 'Enter' });
    expect(onPick).toHaveBeenCalledWith('o');
  });

  it('changes the value by typing while closed', () => {
    const onPick = vi.fn();
    render(<Harness onPick={onPick} />);
    fireEvent.keyDown(trigger(), { key: 'l' });
    expect(onPick).toHaveBeenCalledWith('l');
  });

  it('closes on Escape without letting a parent panel see the key', () => {
    const outer = vi.fn();
    render(
      <div onKeyDown={outer}>
        <Harness />
      </div>,
    );
    const onWindow = vi.fn();
    document.addEventListener('keydown', onWindow, true);
    fireEvent.click(trigger());
    fireEvent.keyDown(trigger(), { key: 'Escape' });
    document.removeEventListener('keydown', onWindow, true);
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onWindow).not.toHaveBeenCalled();
    expect(outer).not.toHaveBeenCalled();
  });

  it('closes on a press outside, but not inside the menu', () => {
    render(<Harness />);
    fireEvent.click(trigger());
    fireEvent.mouseDown(screen.getByRole('option', { name: 'Apple' }));
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('marks its menu as a floating panel so the host panel stays open', () => {
    render(<Harness />);
    fireEvent.click(trigger());
    expect(screen.getByRole('listbox').closest('[data-floating-panel]')).not.toBeNull();
  });

  it('takes options as data and a number as the value', () => {
    const onPick = vi.fn();
    render(<Select aria-label="Speed" value={1} onChange={onPick} options={[{ value: '1', label: '1×' }, { value: '2', label: '2×' }]} />);
    expect(screen.getByRole('combobox', { name: 'Speed' })).toHaveTextContent('1×');
    fireEvent.click(screen.getByRole('combobox', { name: 'Speed' }));
    fireEvent.click(screen.getByRole('option', { name: '2×' }));
    expect(onPick).toHaveBeenCalledWith('2');
  });

  it('shows the placeholder when no option matches', () => {
    render(<Select aria-label="Pick" value="" placeholder="Choose…" onChange={vi.fn()} options={[{ value: 'x', label: 'X' }]} />);
    expect(screen.getByRole('combobox', { name: 'Pick' })).toHaveTextContent('Choose…');
  });

  it('does not open when disabled', () => {
    render(<Select aria-label="Off" value="x" disabled onChange={vi.fn()} options={[{ value: 'x', label: 'X' }]} />);
    fireEvent.click(screen.getByRole('combobox', { name: 'Off' }));
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});
