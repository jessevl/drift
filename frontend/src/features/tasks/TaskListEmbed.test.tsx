/**
 * @file TaskListEmbed.test.tsx
 * @description Tests the task list embed: it shows the open tasks of its list, ticking one completes it inline (and a repeating task creates its next instance), done tasks fold away, a field adds a task, and a title opens the edit dialog. It is the component a page's item embed renders.
 * Used by: Vitest.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
import { setupUser } from '@/test-utils/user';

const adapter = {
  offlineCreateTask: vi.fn(async (input: Record<string, unknown>) => ({ workspace: 'w', completed: false, ...input, id: (input.id as string | undefined) ?? `new-${Math.random()}` })),
  offlineUpdateTask: vi.fn(async () => undefined),
  offlineDeleteTask: vi.fn(async () => undefined),
};
vi.mock('@/sync/adapter', () => adapter);
vi.mock('@/sync/engine', () => ({ syncEngine: { subscribe: () => () => undefined } }));
vi.mock('@frameer/components', async (importOriginal) => ({ ...(await importOriginal<object>()), toastSuccess: vi.fn(), toastError: vi.fn() }));
vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ history: { push: vi.fn() } }) }));

const { TaskListEmbed } = await import('./TaskListEmbed');
const { useItemsStore } = await import('@/stores/itemsStore');
const { useTasksStore } = await import('@/stores/tasksStore');
const { useTaskUiStore } = await import('@/stores/taskUiStore');

const today = new Date();
const iso = (offset: number) => {
  const d = new Date(today);
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const userEvent = setupUser();

beforeEach(() => {
  vi.clearAllMocks();
  useItemsStore.getState().applyBulkLoad([makeItem({ id: 'list', type: 'tasks', name: 'Renovation plan.dtasks' })]);
  useTasksStore.getState().applyBulkLoad([
    { id: 'a', workspace: 'w', list: 'list', title: 'Call plumber', completed: false, dueDate: iso(0) },
    { id: 'b', workspace: 'w', list: 'list', title: 'Order boards', completed: false },
    { id: 'c', workspace: 'w', list: 'list', title: 'Old job', completed: true },
    { id: 'x', workspace: 'w', list: 'other', title: 'Elsewhere', completed: false },
  ]);
  useTaskUiStore.setState({ editModalId: null });
});

describe('TaskListEmbed', () => {
  it('shows the list name and its open tasks only', () => {
    render(<TaskListEmbed itemId="list" />);
    expect(screen.getByRole('link', { name: 'Renovation plan' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Tasks in Renovation plan' })).toBeInTheDocument();
    const open = within(screen.getByRole('list', { name: 'Open tasks' }));
    expect(open.getByText('Call plumber')).toBeInTheDocument();
    expect(open.getByText('Order boards')).toBeInTheDocument();
    expect(screen.queryByText('Elsewhere')).not.toBeInTheDocument();
    expect(screen.queryByText('Old job')).not.toBeInTheDocument();
    expect(screen.getByText('2 open')).toBeInTheDocument();
  });

  it('completes a task inline', async () => {
    render(<TaskListEmbed itemId="list" />);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Complete “Call plumber”' }));
    expect(useTasksStore.getState().tasksById.a?.completed).toBe(true);
    expect(adapter.offlineUpdateTask).toHaveBeenCalledWith('a', expect.objectContaining({ completed: true }));
    expect(screen.queryByText('Call plumber')).not.toBeInTheDocument();
    expect(screen.getByText('1 open')).toBeInTheDocument();
  });

  it('a repeating task creates its next instance when ticked', async () => {
    useTasksStore.getState().updateTask('a', { recurrence: { type: 'daily', interval: 1, endType: 'never', anchorDate: iso(0) } });
    render(<TaskListEmbed itemId="list" />);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Complete “Call plumber”' }));
    await waitFor(() => expect(screen.getByText('Call plumber')).toBeInTheDocument());
    const next = Object.values(useTasksStore.getState().tasksById).filter((t) => t.title === 'Call plumber' && !t.completed);
    expect(next).toHaveLength(1);
    expect(next[0]?.dueDate).toBe(iso(1));
  });

  it('folds the done tasks away and shows them on request', async () => {
    render(<TaskListEmbed itemId="list" />);
    await userEvent.click(screen.getByRole('button', { name: '1 done' }));
    expect(within(screen.getByRole('list', { name: 'Completed tasks' })).getByText('Old job')).toBeInTheDocument();
  });

  it('adds a task with Enter and opens a task in the edit dialog', async () => {
    render(<TaskListEmbed itemId="list" />);
    const field = screen.getByRole('textbox', { name: 'Add a task to Renovation plan' });
    await userEvent.type(field, 'Buy paint');
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => expect(Object.values(useTasksStore.getState().tasksById).some((t) => t.title === 'Buy paint' && t.list === 'list')).toBe(true));
    await userEvent.click(screen.getByRole('button', { name: 'Order boards' }));
    expect(useTaskUiStore.getState().editModalId).toBe('b');
  });

  it('says so when the list is not on this device', () => {
    render(<TaskListEmbed itemId="gone" />);
    expect(screen.getByText('This task list is not available.')).toBeInTheDocument();
  });
});
