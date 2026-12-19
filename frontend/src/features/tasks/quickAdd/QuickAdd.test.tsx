/**
 * @file QuickAdd.test.tsx
 * @description Tests the quick-add field: finished words become chips, the preview says where the task lands, Backspace in an empty field brings the last chip back as text, and Enter adds the task with what the chips said.
 * Used by: Vitest.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';

const adapter = {
  offlineCreateTask: vi.fn(async (input: Record<string, unknown>) => ({ workspace: 'w', completed: false, ...input, id: 'new' })),
  offlineUpdateTask: vi.fn(async () => undefined),
  offlineDeleteTask: vi.fn(async () => undefined),
};
vi.mock('@/sync/adapter', () => adapter);
vi.mock('@/sync/engine', () => ({ syncEngine: { subscribe: () => () => undefined } }));
vi.mock('@frameer/components', async (importOriginal) => ({ ...(await importOriginal<object>()), toastSuccess: vi.fn(), toastError: vi.fn(), toastInfo: vi.fn() }));

const { QuickAdd } = await import('./QuickAdd');
const { useItemsStore } = await import('@/stores/itemsStore');
const { useTasksStore } = await import('@/stores/tasksStore');

beforeEach(() => {
  vi.clearAllMocks();
  useItemsStore.getState().applyBulkLoad([makeItem({ id: 'reno', type: 'tasks', name: 'Renovation plan.dtasks' }), makeItem({ id: 'inbox', type: 'tasks', name: 'Inbox.dtasks', system: 'inbox' })]);
  useTasksStore.getState().applyBulkLoad([]);
});

const field = () => screen.getByRole('combobox', { name: 'Add a task' });
const type = (value: string) => fireEvent.change(field(), { target: { value } });

describe('QuickAdd', () => {
  it('turns finished words into chips and previews where the task lands', () => {
    render(<QuickAdd />);
    type('Order skirting boards !2 ');
    expect(screen.getAllByTestId('quick-chip').map((c) => c.textContent)).toEqual(['P2']);
    expect(field()).toHaveValue('Order skirting boards ');
    expect(screen.getByText(/Lands in/)).toHaveTextContent('Lands in Inbox · priority 2');
    type('Order skirting boards #renovation-plan ');
    expect(screen.getByText(/Lands in/)).toHaveTextContent('Lands in Renovation plan');
  });

  it('makes a chip of a two-word date and of a time range, and says what it did not understand', () => {
    render(<QuickAdd />);
    type('Party Dec 24 3-4pm ');
    expect(screen.getAllByTestId('quick-chip').map((c) => c.textContent)).toEqual(['Dec 24', '15:00 to 16:00']);
    type('Call mom at midnight ');
    expect(screen.getByTestId('quick-add-unread')).toHaveTextContent('not understood: “midnight”');
    type('Call mom ');
    expect(screen.queryByTestId('quick-add-unread')).toBeNull();
  });

  it('brings the last chip back as text on Backspace in an empty field', () => {
    render(<QuickAdd />);
    type('!1 ');
    expect(screen.getAllByTestId('quick-chip')).toHaveLength(1);
    fireEvent.keyDown(field(), { key: 'Backspace' });
    expect(screen.queryAllByTestId('quick-chip')).toHaveLength(0);
    expect(field()).toHaveValue('!1');
  });

  it('shows the Tab hint and lets Tab change the list the task lands in', async () => {
    render(<QuickAdd />);
    expect(screen.queryByText('⇥ change list')).toBeNull();
    type('Call plumber');
    expect(screen.getByText('⇥ change list')).toBeInTheDocument();
    const before = screen.getByText(/Lands in/).textContent;
    expect(fireEvent.keyDown(field(), { key: 'Tab' })).toBe(false);
    expect(screen.getByText(/Lands in/).textContent).not.toBe(before);
    fireEvent.keyDown(field(), { key: 'Enter' });
    await vi.waitFor(() => expect(adapter.offlineCreateTask).toHaveBeenCalledWith(expect.objectContaining({ title: 'Call plumber', list: expect.not.stringMatching(/^$/) })));
  });

  it('leaves Tab alone while the field is empty', () => {
    render(<QuickAdd />);
    expect(fireEvent.keyDown(field(), { key: 'Tab' })).toBe(true);
  });

  it('adds the task with the chips and clears the field', async () => {
    render(<QuickAdd />);
    type('Call plumber !1 ');
    fireEvent.keyDown(field(), { key: 'Enter' });
    await vi.waitFor(() => expect(adapter.offlineCreateTask).toHaveBeenCalled());
    expect(adapter.offlineCreateTask).toHaveBeenCalledWith(expect.objectContaining({ title: 'Call plumber', priority: 'High', list: 'inbox' }));
    await vi.waitFor(() => expect(field()).toHaveValue(''));
    expect(screen.queryAllByTestId('quick-chip')).toHaveLength(0);
  });

  it('starts from a seed with its finished words as chips, a lead chip first, and says where Backspace goes', () => {
    render(<QuickAdd seed="Buy compost tomorrow +garden" lead={<span data-testid="lead">Task</span>} onExit={vi.fn()} />);
    expect(screen.getByTestId('lead')).toBeInTheDocument();
    expect(screen.getAllByTestId('quick-chip').length).toBeGreaterThanOrEqual(1);
    expect(field()).toHaveValue('Buy compost ');
    expect(screen.getByText('⌫ remove a chip')).toBeInTheDocument();
  });

  it('names where Backspace goes when a seed has no chips', () => {
    render(<QuickAdd seed="Buy compost" onExit={vi.fn()} />);
    expect(screen.queryAllByTestId('quick-chip')).toHaveLength(0);
    expect(screen.getByText('⌫ on empty: back to search')).toBeInTheDocument();
  });

  it('hands the field back on Backspace once nothing is left, and reports an added task', async () => {
    const onExit = vi.fn();
    const onAdded = vi.fn();
    render(<QuickAdd onExit={onExit} onAdded={onAdded} />);
    fireEvent.keyDown(field(), { key: 'Backspace' });
    expect(onExit).toHaveBeenCalledTimes(1);
    type('Call plumber');
    fireEvent.keyDown(field(), { key: 'Enter' });
    await vi.waitFor(() => expect(onAdded).toHaveBeenCalledTimes(1));
  });

  it('offers "Add N tasks" for pasted lines, reads each line, and undoes them together', async () => {
    adapter.offlineCreateTask.mockImplementation(async (input: Record<string, unknown>) => ({ workspace: 'w', completed: false, ...input, id: `new-${String(input.title)}` }));
    render(<QuickAdd />);
    fireEvent.paste(field(), { clipboardData: { getData: () => '- Milk !1\n- Eggs tomorrow\n- Bread' } });
    const add = await screen.findByRole('button', { name: 'Add 3 tasks' });
    expect(field()).toHaveValue('');
    fireEvent.click(add);
    await vi.waitFor(() => expect(adapter.offlineCreateTask).toHaveBeenCalledTimes(3));
    expect(adapter.offlineCreateTask).toHaveBeenCalledWith(expect.objectContaining({ title: 'Milk', priority: 'High', list: 'inbox' }));
    expect(adapter.offlineCreateTask).toHaveBeenCalledWith(expect.objectContaining({ title: 'Eggs' }));
    expect(screen.queryByRole('button', { name: 'Add 3 tasks' })).toBeNull();
    const { undoLastTaskAction } = await import('@/stores/tasksUndo');
    expect(undoLastTaskAction()).toBe(true);
    await vi.waitFor(() => expect(adapter.offlineDeleteTask).toHaveBeenCalledTimes(3));
  });

  it('takes a single pasted line as text', () => {
    render(<QuickAdd />);
    expect(fireEvent.paste(field(), { clipboardData: { getData: () => 'one line' } })).toBe(true);
    expect(screen.queryByRole('button', { name: /Add \d+ tasks/ })).toBeNull();
  });
});
