/**
 * @file HomeScreen.test.tsx
 * @description Tests Home as a Today hub: the greeting and facts, the omnibox (chips live, ↵ creates, ⇧↵ and plain text open the palette), "Jump back in" tiles with their reasons, the Today card (progress, overdue, completing) and the Journal card's streak.
 * Used by: Vitest.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import dayjs from 'dayjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
import type { Task } from '@/features/tasks/types';
import { TaskFieldContext, type TaskFieldProps } from '@/lib/taskField';
import type { ParsedTask } from './omnibox';

const push = vi.fn();
const navigate = vi.fn();
vi.mock('@tanstack/react-router', () => ({
  useRouter: () => ({ history: { push }, state: { location: { pathname: '/' } } }),
  useNavigate: () => navigate,
  useLocation: () => ({ pathname: '/' }),
}));
vi.mock('@/api/homeApi', () => ({ fetchSuggested: vi.fn(), fetchWorkspaceActivity: vi.fn(), fetchMeList: vi.fn() }));
vi.mock('@/api/itemsApi', () => ({ fetchChildren: vi.fn().mockResolvedValue({ items: [], nextCursor: null }) }));

const homeApi = await import('@/api/homeApi');
const { HomeScreen } = await import('./HomeScreen');
const { useAuthStore } = await import('@/stores/authStore');
const { useItemsStore } = await import('@/stores/itemsStore');
const { useTasksStore } = await import('@/stores/tasksStore');
const { useUIStore } = await import('@/stores/uiStore');
const { useWorkspaceStore } = await import('@/stores/workspaceStore');

const plan = makeItem({ id: 'plan', type: 'tasks', name: 'Renovation plan.dtasks' });
const inbox = makeItem({ id: 'inbox', type: 'tasks', name: 'Inbox.dtasks', system: 'inbox' });
const budget = makeItem({ id: 'budget', type: 'page', name: 'Budget.dpage', excerpt: 'Running total for the renovation.' });
const photos = makeItem({ id: 'photos', type: 'folder', name: 'Site photos' });
const today = dayjs().format('YYYY-MM-DD');

/** A stand-in for the tasks feature's parser: "fri" is a date, "#x" a tag, "!high" a priority. */
const parseTask = (text: string): ParsedTask => {
  const words = text.split(/\s+/);
  return {
    title: words.filter((w) => !/^(#|!)/.test(w) && w !== 'fri').join(' '),
    tags: words.filter((w) => w.startsWith('#')).map((w) => w.slice(1)),
    ...(words.includes('fri') ? { dueDate: '2026-10-23' } : {}),
    ...(words.includes('!high') ? { priority: 'High' as const } : {}),
  };
};

const task = (id: string, extra: Partial<Task>): Task => ({ id, list: 'plan', title: id, completed: false, ...extra });

function show() {
  return render(<HomeScreen parseTask={parseTask} />);
}

beforeEach(() => {
  push.mockReset();
  navigate.mockReset();
  useAuthStore.setState({ user: { id: 'u1', email: 'jelle@verbeek.example', name: 'Jelle Verbeek', avatar: '', verified: true, timezone: '', theme: 'system', defaultWorkspace: 'w' } });
  useWorkspaceStore.setState({ currentWorkspaceId: 'w', currentWorkspace: { id: 'w', name: 'Team', owner: 'u1', isPersonal: false, storageUsed: 1024, rootCount: 0, role: 'owner' } });
  useItemsStore.getState().reset();
  useItemsStore.getState().applyBulkLoad([plan, inbox, budget]);
  useTasksStore.setState({ tasksById: {} });
  useUIStore.setState({ paletteOpen: false, paletteQuery: '', paletteFilters: {} });
  vi.mocked(homeApi.fetchSuggested).mockResolvedValue([
    { item: budget, reason: 'you_edited', at: '2026-10-11 08:00:00.000Z', actor: '', actorName: '', count: 0 },
    { item: plan, reason: 'due_today', at: '2026-10-11', actor: '', actorName: '', count: 2 },
    { item: photos, reason: 'added_by', at: '2026-10-11 07:00:00.000Z', actor: 'u2', actorName: 'Mila', count: 0 },
    { item: budget, reason: 'edited_by', at: '2026-10-11 06:00:00.000Z', actor: 'u2', actorName: 'Mila', count: 0 },
  ]);
  vi.mocked(homeApi.fetchWorkspaceActivity).mockResolvedValue({
    items: [
      { id: 'a1', item: 'budget', actor: 'u2', actorName: 'Mila', action: 'edited', created: '2026-10-11 08:15:00.000Z', data: { name: 'Budget.dpage', type: 'page', parent: '', count: 1, names: [], last: '' } },
      { id: 'a2', item: 'budget', actor: 'u1', actorName: 'Jelle', action: 'edited', created: '2026-10-11 08:10:00.000Z', data: { name: 'Budget.dpage', type: 'page', parent: '', count: 1, names: [], last: '' } },
    ],
    nextCursor: null,
  });
});

describe('HomeScreen', () => {
  it('greets the person by first name with a line of facts', async () => {
    show();
    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading).toHaveTextContent(/^Good (morning|afternoon|evening), Jelle$/);
    expect(within(heading).getByText('Jelle')).toHaveClass('text-[var(--coral)]');
    expect(screen.getByTestId('home-facts')).toHaveTextContent(dayjs().format('dddd D MMMM'));
    await screen.findAllByTestId('suggestion');
    expect(screen.getByTestId('home-facts')).toHaveTextContent('Mila edited Budget');
  });

  it('has no New menu and no root listing', async () => {
    show();
    expect(screen.queryByRole('button', { name: /^New/ })).toBeNull();
    expect(screen.queryByRole('grid')).toBeNull();
    await screen.findAllByTestId('suggestion');
  });

  it('lists up to four suggestions with their reasons, each linking to its item', async () => {
    show();
    const tiles = await screen.findAllByTestId('suggestion');
    expect(tiles).toHaveLength(4);
    expect(tiles[0]).toHaveAttribute('href', '/i/budget');
    expect(tiles[0]).toHaveTextContent('You ·');
    expect(tiles[0]).toHaveTextContent('Running total for the renovation.');
    expect(tiles[1]).toHaveTextContent('Due today · 2 tasks');
    expect(tiles[2]).toHaveAttribute('href', '/drive/f/photos');
    expect(tiles[2]).toHaveTextContent('Mila added');
    expect(tiles[3]).toHaveTextContent('Mila ·');
    expect(screen.getByRole('link', { name: 'All recent' })).toHaveAttribute('href', '/drive/recent');
  });

  it('says so when there is nothing to jump back to', async () => {
    vi.mocked(homeApi.fetchSuggested).mockResolvedValue([]);
    show();
    expect(await screen.findByTestId('suggestions-empty')).toBeInTheDocument();
  });

  it('folds "Jump back in" away and remembers it on this browser', async () => {
    localStorage.removeItem('drift-home-jump-collapsed');
    const first = show();
    await screen.findAllByTestId('suggestion');
    const toggle = screen.getByRole('button', { name: 'Jump back in' });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    first.unmount();
    show();
    expect(screen.getByRole('button', { name: 'Jump back in' })).toHaveAttribute('aria-expanded', 'false');
    localStorage.removeItem('drift-home-jump-collapsed');
  });

  it('has no "From your people" and no smart folders section', async () => {
    show();
    await screen.findAllByTestId('suggestion');
    expect(screen.queryByTestId('people-row')).toBeNull();
    expect(screen.queryByText('From your people')).toBeNull();
    expect(screen.queryByTestId('home-smart')).toBeNull();
  });
});

describe('the omnibox', () => {
  // The stand-in parser answers 2026-10-23 for "fri", and the chip words a date by its distance from today ("Tomorrow" on the
  // 22nd, "Fri 23 Oct" otherwise): so the clock is fixed, and only Date is faked, because findBy and waitFor run on real timers.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 20, 12, 0, 0));
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const type = (value: string) => fireEvent.change(screen.getByRole('textbox', { name: 'Search or create' }), { target: { value } });
  const press = (key: string, shiftKey = false) => fireEvent.keyDown(screen.getByRole('textbox', { name: 'Search or create' }), { key, shiftKey });

  it('shows what a task line will create as chips while typing', async () => {
    show();
    type('task Call plumber fri #renovation !high');
    const chips = screen.getAllByTestId('omni-chip').map((chip) => chip.textContent);
    expect(chips).toEqual(['Task in Inbox', 'Fri 23 Oct', 'renovation', 'High']);
    await screen.findAllByTestId('suggestion');
  });

  it('creates the task on Enter, with its date, priority and tag, and clears the field', async () => {
    const addTask = vi.fn().mockResolvedValue('t1');
    useTasksStore.setState({ addTask });
    show();
    type('task Call plumber fri #renovation !high');
    press('Enter');
    await waitFor(() => expect(addTask).toHaveBeenCalledTimes(1));
    expect(addTask).toHaveBeenCalledWith({ list: 'inbox', title: 'Call plumber', dueDate: '2026-10-23', priority: 'High', tag: 'renovation' });
    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Search or create' })).toHaveValue(''));
  });

  it('opens the palette with the text on Enter for a search, and on Shift+Enter for a creation line', async () => {
    show();
    type('budget');
    press('Enter');
    expect(useUIStore.getState()).toMatchObject({ paletteOpen: true, paletteQuery: 'budget' });
    useUIStore.setState({ paletteOpen: false, paletteQuery: '' });
    type('task Call plumber');
    press('Enter', true);
    expect(useUIStore.getState()).toMatchObject({ paletteOpen: true, paletteQuery: 'task Call plumber' });
    await screen.findAllByTestId('suggestion');
  });
});

describe('the omnibox with the quick-add field', () => {
  // Stands in for the tasks feature's field: it shows its seed and offers the two ways out.
  function FakeField({ seed, onExit, onAdded }: TaskFieldProps) {
    return (
      <div>
        <input aria-label="Add a task" defaultValue={seed} />
        <button type="button" onClick={onExit}>
          exit
        </button>
        <button type="button" onClick={onAdded}>
          added
        </button>
      </div>
    );
  }
  const showWithField = () =>
    render(
      <TaskFieldContext.Provider value={(props) => <FakeField {...props} />}>
        <HomeScreen parseTask={parseTask} />
      </TaskFieldContext.Provider>,
    );
  const type = (value: string) => fireEvent.change(screen.getByRole('textbox', { name: 'Search or create' }), { target: { value } });

  it('hands a line that reads as a task to the field, with what followed the word', async () => {
    showWithField();
    type('task Buy compost tomorrow');
    expect(screen.getByRole('textbox', { name: 'Add a task' })).toHaveValue('Buy compost tomorrow');
    expect(screen.queryByRole('textbox', { name: 'Search or create' })).toBeNull();
    await screen.findAllByTestId('suggestion');
  });

  it('keeps search lines and other types in the plain field', async () => {
    showWithField();
    type('page Meeting notes');
    expect(screen.getByRole('textbox', { name: 'Search or create' })).toBeInTheDocument();
    expect(screen.getByTestId('omni-chip')).toHaveTextContent('Page in Pages');
    await screen.findAllByTestId('suggestion');
  });

  it('goes back to an empty search field and focuses it when the field lets go', async () => {
    showWithField();
    type('task Buy compost');
    fireEvent.click(screen.getByRole('button', { name: 'exit' }));
    const search = screen.getByRole('textbox', { name: 'Search or create' });
    expect(search).toHaveValue('');
    expect(search).toHaveFocus();
    await screen.findAllByTestId('suggestion');
  });
});

describe('the tasks due today', () => {
  it('counts the open tasks due today, says how many are overdue, and links them to Today in Tasks', async () => {
    useTasksStore.setState({
      tasksById: {
        a: task('a', { dueDate: today, title: 'Call plumber' }),
        b: task('b', { dueDate: today, completed: true, completedAt: new Date().toISOString(), title: 'Read the welcome page' }),
        c: task('c', { dueDate: '2020-01-01', title: 'Send deposit' }),
      },
    });
    show();
    expect(within(screen.getByTestId('home-facts')).getByRole('link', { name: '1 task due today · 1 overdue' })).toHaveAttribute('href', '/tasks');
    await screen.findAllByTestId('suggestion');
  });
});

describe('the Journal pill', () => {
  it('shows the streak and the seven-day strip', async () => {
    const journal = makeItem({ id: 'journal', type: 'folder', name: 'Journal', system: 'journal' });
    const days = [0, 1, 2].map((ago) => makeItem({ id: `day${ago}`, parent: 'journal', name: `${dayjs().subtract(ago, 'day').format('YYYY-MM-DD')}.dpage` }));
    useItemsStore.getState().applyBulkLoad([plan, inbox, budget, journal, ...days]);
    show();
    const card = screen.getByTestId('home-journal');
    expect(card).toHaveTextContent('3-day streak');
    expect(within(card).getAllByRole('listitem')).toHaveLength(7);
    expect(within(card).getAllByRole('listitem').filter((cell) => cell.getAttribute('data-filled') === 'true')).toHaveLength(3);
    expect(within(card).getByRole('link', { name: /today’s page/ })).toHaveAttribute('href', '/i/day0');  // the entry is on this device: the link goes straight to it
    await screen.findAllByTestId('suggestion');
  });
});
