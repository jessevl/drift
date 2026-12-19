/**
 * @file PickerShell.test.tsx
 * @description Tests the destination picker's loading shell: it takes the focus and what is typed, an early Enter moves nothing there but is held for the picker, and the picker that replaces it goes on with the same text.
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as itemsApi from '@/api/itemsApi';
import * as searchApi from '@/api/searchApi';
import { makeItem } from '@/test-utils/items';
import { useDestinationPickerStore } from '@/stores/destinationPickerStore';
import { useItemsStore } from '@/stores/itemsStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { DestinationPicker } from './DestinationPicker';
import { PickerShell } from './PickerShell';

vi.mock('@/api/itemsApi', () => ({ fetchChildren: vi.fn() }));
vi.mock('@/api/searchApi', () => ({ searchItemNames: vi.fn(async () => []) }));

const file = makeItem({ id: 'f1', type: 'file', name: 'Energy contract.pdf' });

beforeEach(() => {
  vi.mocked(itemsApi.fetchChildren).mockResolvedValue({ items: [], nextCursor: null });
  useItemsStore.getState().applyBulkLoad([file]);
  useWorkspaceStore.setState({ currentWorkspaceId: 'w' });
  useDestinationPickerStore.getState().close();
});

describe('PickerShell', () => {
  it('keeps what is typed, takes no Enter, and hands the text to the picker', async () => {
    const move = vi.spyOn(useItemsStore.getState(), 'moveItems').mockResolvedValue();
    const shell = render(<PickerShell />);
    act(() => useDestinationPickerStore.getState().request('move', [file]));
    expect(screen.getByRole('dialog')).toHaveAccessibleName('Move “Energy contract.pdf” to…');
    expect(screen.getByText('Loading folders…')).toBeInTheDocument();
    const field = screen.getByRole('textbox', { name: 'Search folders' });
    expect(field).toHaveFocus();
    fireEvent.change(field, { target: { value: 'Arch' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(move).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Move here' })).toBeDisabled();
    expect(useDestinationPickerStore.getState().open).toBe(true);
    // The Enter is held for the picker.
    expect(useDestinationPickerStore.getState().heldEnter).toBe(true);

    shell.unmount();
    render(<DestinationPicker />);
    const picker = screen.getByRole('textbox', { name: 'Search folders' });
    expect(picker).toHaveValue('Arch');
    expect(picker).toHaveFocus();
    // The search for "Arch" finds nothing: the held Enter is dropped and nothing moves.
    await vi.waitFor(() => expect(useDestinationPickerStore.getState().heldEnter).toBe(false));
    expect(move).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('runs an Enter held in the shell once the picker has found a folder that fits', async () => {
    vi.mocked(searchApi.searchItemNames).mockResolvedValueOnce([{ id: 'arch', name: 'Archive', type: 'folder', parent: '', path: '/', icon: '', color: '', match: 'name' }]);
    const move = vi.spyOn(useItemsStore.getState(), 'moveItems').mockResolvedValue();
    const shell = render(<PickerShell />);
    act(() => useDestinationPickerStore.getState().request('move', [file]));
    const field = screen.getByRole('textbox', { name: 'Search folders' });
    fireEvent.change(field, { target: { value: 'Arch' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    shell.unmount();
    render(<DestinationPicker />);
    await vi.waitFor(() => expect(move).toHaveBeenCalledWith(['f1'], 'arch'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('renders nothing while the picker is closed', () => {
    render(<PickerShell />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
