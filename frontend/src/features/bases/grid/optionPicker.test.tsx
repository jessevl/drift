/**
 * @file optionPicker.test.tsx
 * @description The multi-select picker keeps its ticks however it closes: a click on another cell (which unmounts the editor), Escape, or the panel's own close; a single select still cancels on Escape.
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { FieldDef } from '@/items/bases/types';
import { CellEditor } from './CellEditor';

const tags: FieldDef = { id: 'f_tags', name: 'Tags', type: 'multiSelect', config: { options: [{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }] } } as FieldDef;
const one: FieldDef = { ...tags, id: 'f_one', name: 'One', type: 'select' } as FieldDef;

describe('the option picker', () => {
  it('saves a multi-select tick when the editor goes away without closing its panel', async () => {
    const onCommit = vi.fn();
    const onCancel = vi.fn();
    const view = render(<CellEditor field={tags} value={['a']} onCommit={onCommit} onCancel={onCancel} />);
    fireEvent.click(await screen.findByRole('option', { name: /Beta/ }));
    expect(onCommit).not.toHaveBeenCalled();
    view.unmount();
    expect(onCommit).toHaveBeenCalledWith(['a', 'b']);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('keeps multi-select ticks on Escape, and saves once', async () => {
    const onCommit = vi.fn();
    const view = render(<CellEditor field={tags} value={[]} onCommit={onCommit} onCancel={vi.fn()} />);
    fireEvent.click(await screen.findByRole('option', { name: /Alpha/ }));
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Search options' }), { key: 'Escape' });
    view.unmount();
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(['a']);
  });

  it('cancels when nothing changed, and a single select still cancels on Escape', async () => {
    const onCommit = vi.fn();
    const onCancel = vi.fn();
    const multi = render(<CellEditor field={tags} value={['a']} onCommit={onCommit} onCancel={onCancel} />);
    await screen.findByRole('option', { name: /Alpha/ });
    multi.unmount();
    expect(onCommit).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledTimes(1);
    const single = render(<CellEditor field={one} value="a" onCommit={onCommit} onCancel={onCancel} />);
    fireEvent.keyDown(await screen.findByRole('textbox', { name: 'Search options' }), { key: 'Escape' });
    single.unmount();
    expect(onCommit).not.toHaveBeenCalled();
  });
});
