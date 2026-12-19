/**
 * @file TaskListPicker.test.tsx
 * @description Tests the task move picker opened by the M key: the search field has focus at once, typing filters the lists, the arrows move the highlight and Enter moves the tasks to the highlighted list; keys typed into the loading shell carry over, and an Enter there is held until the picker has the lists.
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTree } from '@/test-utils/items';
import { useDestinationPickerStore } from '@/stores/destinationPickerStore';
import { useItemsStore } from '@/stores/itemsStore';
import { useTasksStore } from '@/stores/tasksStore';
import { DestinationPicker } from './DestinationPicker';
import { PickerShell } from './PickerShell';

vi.mock('@frameer/components', async (importOriginal) => ({ ...(await importOriginal<typeof import('@frameer/components')>()), toastSuccess: vi.fn(), toastError: vi.fn() }));

const tree = buildTree({
  Tasks: { children: { Inbox: { type: 'tasks' }, Hiring: { type: 'tasks' }, Household: { type: 'tasks' } } },
});

let moved: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  useItemsStore.getState().applyBulkLoad(tree);
  useDestinationPickerStore.getState().close();
  useTasksStore.setState({ tasksById: { t1: { id: 't1', title: 'Call', list: 'Inbox', completed: false } as never } });
  moved = vi.spyOn(useTasksStore.getState(), 'moveTasksToList').mockImplementation(() => undefined);
});

async function open() {
  render(<DestinationPicker />);
  await act(async () => useDestinationPickerStore.getState().requestTasks(['t1']));
}

describe('TaskListPicker keyboard', () => {
  it('focuses the search field when it opens', async () => {
    await open();
    const search = screen.getByPlaceholderText('Search task lists');
    await vi.waitFor(() => expect(document.activeElement).toBe(search));
  });

  it('filters while typing and moves on Enter', async () => {
    await open();
    const search = screen.getByPlaceholderText('Search task lists');
    fireEvent.change(search, { target: { value: 'hir' } });
    expect(screen.queryByText('Household')).toBeNull();
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(moved).toHaveBeenCalledWith(['t1'], 'Hiring', undefined, 'Hiring');
  });

  it('moves the highlight with the arrows', async () => {
    await open();
    const search = screen.getByPlaceholderText('Search task lists');
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(moved).toHaveBeenCalledWith(['t1'], 'Household', undefined, 'Household');
  });

  it('starts from what was typed into the frame while it loaded, with the caret after it', async () => {
    useDestinationPickerStore.getState().requestTasks(['t1']);
    useDestinationPickerStore.getState().setQuery('hou');
    render(<DestinationPicker />);
    const search = screen.getByPlaceholderText<HTMLInputElement>('Search task lists');
    expect(search.value).toBe('hou');
    expect(search.selectionStart).toBe(3);
    expect(screen.queryByText('Hiring')).toBeNull();
    expect(moved).not.toHaveBeenCalled();
  });

  it('holds an Enter pressed in the loading shell and moves once the picker has the lists', async () => {
    useDestinationPickerStore.getState().requestTasks(['t1']);
    const shell = render(<PickerShell />);
    const field = screen.getByPlaceholderText('Search task lists');
    fireEvent.change(field, { target: { value: 'hir' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(moved).not.toHaveBeenCalled();
    shell.unmount();
    await act(async () => render(<DestinationPicker />));
    expect(moved).toHaveBeenCalledWith(['t1'], 'Hiring', undefined, 'Hiring');
    expect(useDestinationPickerStore.getState().open).toBe(false);
  });

  it('drops the held Enter when more is typed in the shell, or when nothing matches', async () => {
    useDestinationPickerStore.getState().requestTasks(['t1']);
    const shell = render(<PickerShell />);
    const field = screen.getByPlaceholderText('Search task lists');
    fireEvent.change(field, { target: { value: 'h' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.change(field, { target: { value: 'hir' } });
    shell.unmount();
    await act(async () => render(<DestinationPicker />));
    expect(moved).not.toHaveBeenCalled();
    expect(useDestinationPickerStore.getState().open).toBe(true);
    act(() => useDestinationPickerStore.getState().close());

    useDestinationPickerStore.getState().requestTasks(['t1']);
    useDestinationPickerStore.getState().setQuery('zzz');
    useDestinationPickerStore.getState().holdEnter();
    await act(async () => render(<DestinationPicker />));
    expect(moved).not.toHaveBeenCalled();
    expect(useDestinationPickerStore.getState().heldEnter).toBe(false);
  });
});
