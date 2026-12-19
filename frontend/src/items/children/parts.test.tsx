/**
 * @file parts.test.tsx
 * @description Tests the pieces of a row: the name that turns into a text field (Enter saves, Escape cancels, leaving saves, native extensions stay out of the field), the round checkbox, the avatar, the star mark and the … button.
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { useItemsStore } from '@/stores/itemsStore';
import { usePeopleStore } from '@/stores/peopleStore';
import { useRenameStore } from '@/stores/renameStore';
import { PersonAvatar } from '@/items/ui/PersonAvatar';
import { EditableName, RowMenuButton, SelectCheck, StarMark } from './parts';
import { keepExtension } from './keepExtension';

vi.mock('@frameer/components', async (importOriginal) => ({ ...(await importOriginal<typeof import('@frameer/components')>()), toastError: vi.fn() }));

const page = makeItem({ id: 'pg', type: 'page', name: 'Budget.dpage' });

let rename: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.restoreAllMocks();
  useItemsStore.getState().applyBulkLoad([page]);
  useRenameStore.getState().stop();
  rename = vi.spyOn(useItemsStore.getState(), 'renameItem').mockResolvedValue();
});

describe('EditableName', () => {
  it('hides the native extension outside Drive', () => {
    render(<EditableName item={page} />);
    expect(screen.getByText('Budget')).toBeInTheDocument();
    expect(screen.queryByText('.dpage')).toBeNull();
  });

  it('shows the full name with the extension dimmed in Drive', () => {
    render(<EditableName item={page} context="drive" />);
    expect(screen.getByText('Budget')).toBeInTheDocument();
    expect(screen.getByText('.dpage')).toHaveClass('text-[var(--ink-2)]');
    expect(screen.getByText('.dpage').parentElement).toHaveTextContent('Budget.dpage');
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('becomes a focused field holding the name, selected, while it is renamed', () => {
    render(<EditableName item={page} />);
    act(() => useRenameStore.getState().start('pg'));
    // Outside Drive's file views the label names the page as it is shown, without its extension.
    const field = screen.getByRole('textbox', { name: 'Rename Budget' });
    expect(field).toHaveValue('Budget');
    expect(field).toHaveFocus();
    expect((field as HTMLInputElement).selectionStart).toBe(0);
    expect((field as HTMLInputElement).selectionEnd).toBe('Budget'.length);
  });

  it('is not renamed when another item is', () => {
    render(<EditableName item={page} />);
    act(() => useRenameStore.getState().start('someone-else'));
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('saves on Enter, keeping the native extension', () => {
    render(<EditableName item={page} />);
    act(() => useRenameStore.getState().start('pg'));
    const field = screen.getByRole('textbox');
    fireEvent.change(field, { target: { value: 'Plan' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(rename).toHaveBeenCalledWith('pg', 'Plan.dpage');
    expect(useRenameStore.getState().renamingId).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('edits only the base name of an uploaded file, keeping its extension', () => {
    const report = makeItem({ id: 'rp', type: 'file', name: 'report.pdf' });
    useItemsStore.getState().applyBulkLoad([report]);
    render(<EditableName item={report} />);
    act(() => useRenameStore.getState().start('rp'));
    const field = screen.getByRole('textbox', { name: 'Rename report.pdf' });
    expect(field).toHaveValue('report');
    fireEvent.change(field, { target: { value: 'summary' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(rename).toHaveBeenCalledWith('rp', 'summary.pdf');
  });

  it('cancels on Escape', () => {
    render(<EditableName item={page} />);
    act(() => useRenameStore.getState().start('pg'));
    const field = screen.getByRole('textbox');
    fireEvent.change(field, { target: { value: 'Plan' } });
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(rename).not.toHaveBeenCalled();
    expect(useRenameStore.getState().renamingId).toBeNull();
  });

  it('saves when the field loses focus, once', () => {
    render(<EditableName item={page} />);
    act(() => useRenameStore.getState().start('pg'));
    const field = screen.getByRole('textbox');
    fireEvent.change(field, { target: { value: 'Plan' } });
    fireEvent.blur(field);
    fireEvent.blur(field);
    expect(rename).toHaveBeenCalledTimes(1);
  });

  it('does nothing when the name is unchanged or emptied', () => {
    render(<EditableName item={page} />);
    act(() => useRenameStore.getState().start('pg'));
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
    expect(rename).not.toHaveBeenCalled();

    act(() => useRenameStore.getState().start('pg'));
    const field = screen.getByRole('textbox');
    fireEvent.change(field, { target: { value: '   ' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(rename).not.toHaveBeenCalled();
  });

  it('keeps the keys it handles from reaching the list', () => {
    const onKeyDown = vi.fn();
    render(
      <div onKeyDown={onKeyDown}>
        <EditableName item={page} />
      </div>,
    );
    act(() => useRenameStore.getState().start('pg'));
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'a', metaKey: true });
    expect(onKeyDown).not.toHaveBeenCalled();
  });
});

describe('SelectCheck', () => {
  it('is a pressed button named for the item, and toggles without selecting the row', () => {
    const onToggle = vi.fn();
    const onRowClick = vi.fn();
    render(
      <div onClick={onRowClick}>
        <SelectCheck name="Budget.dpage" selected={false} onToggle={onToggle} />
      </div>,
    );
    const check = screen.getByRole('button', { name: 'Select Budget.dpage' });
    expect(check).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(check);
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(onRowClick).not.toHaveBeenCalled();
  });

  it('shows the selected state', () => {
    render(<SelectCheck name="x" selected onToggle={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Select x' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('with touchBox, is a 44 px button around the 20 px circle', () => {
    render(<SelectCheck name="x" selected onToggle={vi.fn()} touchBox />);
    const check = screen.getByRole('button', { name: 'Select x' });
    expect(check.className).toContain('h-11 w-11');
    expect(screen.getByTestId('select-circle').className).toContain('h-5 w-5');
  });
});

describe('PersonAvatar and StarMark', () => {
  it('shows initials of the person, or a person glyph (never a question mark) for someone unknown', () => {
    usePeopleStore.setState({ names: { u1: 'Ada Lovelace' }, workspace: 'w' });
    const { container, rerender } = render(<PersonAvatar userId="u1" />);
    expect(container).toHaveTextContent('AL');
    rerender(<PersonAvatar userId="nobody" />);
    expect(container).not.toHaveTextContent('?');
    expect(container.querySelector('svg')).not.toBeNull();
  });

  it('marks a starred item and shows nothing otherwise', () => {
    const { rerender } = render(<StarMark starred />);
    expect(screen.getByRole('img', { name: 'Starred' })).toBeInTheDocument();
    rerender(<StarMark starred={false} />);
    expect(screen.queryByRole('img')).toBeNull();
  });
});

describe('RowMenuButton', () => {
  it('is a labelled menu button that opens under itself without selecting the row', () => {
    const onOpen = vi.fn();
    const onRowClick = vi.fn();
    render(
      <div onClick={onRowClick}>
        <RowMenuButton item={page} onOpen={onOpen} />
      </div>,
    );
    const button = screen.getByRole('button', { name: 'Actions for Budget.dpage' });
    expect(button).toHaveAttribute('aria-haspopup', 'menu');
    fireEvent.click(button);
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ rect: expect.any(Object) }));
    expect(onRowClick).not.toHaveBeenCalled();
  });
});

describe('RowMenuButton outside Drive', () => {
  it('names a native item without its extension', () => {
    render(<RowMenuButton item={page} onOpen={vi.fn()} context="app" />);
    expect(screen.getByRole('button', { name: 'Actions for Budget' })).toBeInTheDocument();
  });
});

describe('keepExtension', () => {
  it('adds the extension once', () => {
    expect(keepExtension('Fee proposal', '.odt')).toBe('Fee proposal.odt');
    expect(keepExtension('Fee proposal v3.odt', '.odt')).toBe('Fee proposal v3.odt');
    expect(keepExtension('Fee.ODT', '.odt')).toBe('Fee.ODT');
    expect(keepExtension('.odt', '.odt')).toBe('.odt.odt');
    expect(keepExtension('Notes', '')).toBe('Notes');
  });
});
