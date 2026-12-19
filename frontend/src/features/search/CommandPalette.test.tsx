/**
 * @file CommandPalette.test.tsx
 * @description Tests the command palette dialog: the empty palette, results in groups with highlights, arrow selection, Enter and Escape, scopes (Tab cycles), plain-language filter chips, matches inside documents and tasks in their own group, ⇧↵ showing all, ⌘↵ in a new tab, running commands, creating items and server results after a pause.
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { treeSnapshot } from '@/test-utils/items';

const nav = { goToItem: vi.fn(), router: { history: { push: vi.fn() }, state: { location: { pathname: '/drive' } } } };
const create = vi.fn();
const search = vi.fn();

vi.mock('@/app/useRouterNavigation', () => ({ useRouterNavigation: () => nav }));
vi.mock('@/app/shell/useCreate', () => ({ useCreate: () => ({ run: create }) }));
const createNamedItem = vi.fn();
const addTask = vi.fn();
vi.mock('@/app/shell/createNamed', () => ({ createNamedItem: (...args: unknown[]) => createNamedItem(...args) }));
vi.mock('@/app/shell/createTask', () => ({ createInboxTask: (...args: unknown[]) => addTask(...args) }));
vi.mock('@/api/searchApi', () => ({ searchWorkspace: (...args: unknown[]) => search(...args) }));
const phone = vi.hoisted(() => ({ on: false }));
vi.mock('@frameer/shell/useShellMode', async (importOriginal) => ({ ...(await importOriginal<typeof import('@frameer/shell/useShellMode')>()), useIsMobile: () => phone.on }));

const { CommandPalette } = await import('./CommandPalette');
const { useItemsStore } = await import('@/stores/itemsStore');
const { usePeopleStore } = await import('@/stores/peopleStore');
const { useUIStore } = await import('@/stores/uiStore');
const { useWorkspaceStore } = await import('@/stores/workspaceStore');

const field = () => screen.getByRole('combobox');
const typeIn = (value: string) => fireEvent.change(field(), { target: { value } });
const press = (key: string, init: Partial<KeyboardEventInit> = {}) => fireEvent.keyDown(field(), { key, ...init });
const hit = (extra: Record<string, unknown>) => ({ id: 'far', name: 'Budget scan.pdf', type: 'file', parent: '', path: '/Docs/', icon: '', color: '', match: 'name', ...extra });

beforeEach(() => {
  vi.clearAllMocks();
  phone.on = false;
  localStorage.clear();
  search.mockResolvedValue({ items: [], tasks: [] });
  const snapshot = treeSnapshot({ Docs: { children: { budget: { name: 'Budget.dpage' }, 'budget-plan': { name: 'Budget plan.dpage' } } } });
  useItemsStore.getState().applyBulkLoad(Object.values(snapshot.byId));
  useWorkspaceStore.setState({ currentWorkspaceId: 'w' });
  usePeopleStore.setState({ names: { u2: 'Mila', u3: 'Jelle' }, workspace: 'w' });
  useUIStore.setState({ paletteQuery: '', paletteFilters: {} });
});

describe('CommandPalette', () => {
  it('opens a page or a task list as itself and a file through the Drive', async () => {
    search.mockResolvedValue({ items: [hit({ id: 'far-tasks', name: 'Chores.dtasks', type: 'tasks' }), hit({ id: 'far', name: 'Chores scan.pdf', type: 'file' })], tasks: [] });
    render(<CommandPalette open onClose={vi.fn()} />);
    typeIn('chores');
    // The list is read as "Chores" (its .dtasks is shown, not read out); the file is "Chores scan.pdf".
    fireEvent.click(await screen.findByRole('option', { name: /^Chores(?!\s*scan)/ }));
    expect(nav.router.history.push).toHaveBeenCalledWith('/i/far-tasks');
    expect(nav.goToItem).not.toHaveBeenCalled();
  });

  it('renders nothing while closed', () => {
    render(<CommandPalette open={false} onClose={vi.fn()} />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens as a modal dialog with the field focused and the scope tabs', () => {
    render(<CommandPalette open onClose={vi.fn()} />);
    expect(screen.getByRole('dialog', { name: 'Command palette' })).toHaveAttribute('aria-modal', 'true');
    expect(field()).toHaveFocus();
    expect(within(screen.getByRole('tablist', { name: 'Search scope' })).getAllByRole('tab').map((t) => t.textContent)).toEqual(['All', 'Files', 'Photos', 'Pages', 'Tasks', 'People', 'Commands']);
    expect(screen.getByRole('tab', { name: 'All' })).toHaveAttribute('aria-selected', 'true');
  });

  it('starts with recent searches, suggested filters and recent items', () => {
    localStorage.setItem('drift-recent-searches', JSON.stringify([{ q: 'floor plan', filters: {}, n: 3 }]));
    render(<CommandPalette open onClose={vi.fn()} />);
    expect(screen.getByRole('group', { name: 'Recent searches' })).toHaveTextContent('floor plan3 results');
    expect(within(screen.getByRole('group', { name: 'Try a filter' })).getAllByRole('option').map((o) => o.textContent)).toContain('PDFs');
    expect(screen.getByRole('group', { name: 'Recent' })).toBeInTheDocument();
    expect(field()).toHaveAttribute('placeholder', 'Names and text inside pages, PDFs and tasks');
  });

  it('runs a recent search again and applies a suggested filter as a chip', () => {
    localStorage.setItem('drift-recent-searches', JSON.stringify([{ q: 'budget', filters: {}, n: 2 }]));
    render(<CommandPalette open onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('option', { name: /budget/ }));
    expect(field()).toHaveValue('budget');
  });

  it('applies a suggested filter', () => {
    render(<CommandPalette open onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('option', { name: 'PDFs' }));
    expect(screen.getByTestId('filter-chip')).toHaveTextContent('PDF');
  });

  it('filters as you type, best match first, with the typed words highlighted', () => {
    render(<CommandPalette open onClose={vi.fn()} />);
    typeIn('budget');
    const rows = screen.getAllByTestId('palette-row');
    expect(rows.map((o) => o.textContent)).toEqual(['Budget.dpageDocs', 'Budget plan.dpageDocs']);
    expect(rows[0]).toHaveAttribute('aria-selected', 'true');
    expect(within(rows[0] as HTMLElement).getByText('Budget', { selector: 'mark' })).toBeInTheDocument();
    expect(field()).toHaveAttribute('aria-activedescendant', rows[0]?.id);
  });

  it('moves the selection with the arrows, wrapping around', () => {
    render(<CommandPalette open onClose={vi.fn()} />);
    typeIn('budget');
    press('ArrowDown');
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');
    press('ArrowDown');
    expect(screen.getAllByRole('option')[0]).toHaveAttribute('aria-selected', 'true');
    press('ArrowUp');
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');
  });

  it('opens the selected item with Enter, remembers the search and closes', () => {
    const onClose = vi.fn();
    render(<CommandPalette open onClose={onClose} />);
    typeIn('budget plan');
    press('Enter');
    expect(nav.router.history.push).toHaveBeenCalledWith('/i/budget-plan');
    expect(onClose).toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem('drift-recent-searches') ?? '[]')).toMatchObject([{ q: 'budget plan' }]);
  });

  it('opens the selected item in a new tab with ⌘↵ and stays open', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const onClose = vi.fn();
    render(<CommandPalette open onClose={onClose} />);
    typeIn('budget plan');
    press('Enter', { metaKey: true });
    expect(open).toHaveBeenCalledWith('/i/budget-plan', '_blank', 'noopener');
    expect(onClose).not.toHaveBeenCalled();
    open.mockRestore();
  });

  it('runs a navigation command and a create command', () => {
    render(<CommandPalette open onClose={vi.fn()} />);
    typeIn('go to whiteboards');
    press('Enter');
    expect(nav.router.history.push).toHaveBeenCalledWith('/whiteboards');

    typeIn('new folder');
    press('Enter');
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ type: 'folder' }));
  });

  it('closes on Escape and on a click outside', () => {
    const onClose = vi.fn();
    render(<CommandPalette open onClose={onClose} />);
    press('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.mouseDown(screen.getByTestId('palette-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('shows the highlighted item in the preview pane, and what a command does', () => {
    render(<CommandPalette open onClose={vi.fn()} />);
    typeIn('budget plan');
    expect(screen.getByTestId('item-preview-pane')).toHaveTextContent('Budget plan');
    expect(within(screen.getByTestId('item-preview-pane')).getByRole('button', { name: 'Open' })).toBeInTheDocument();
    typeIn('go to whiteboards');
    expect(screen.getByTestId('item-preview-pane')).toHaveTextContent('Choose to go there.');
  });

  it('creates a page with the typed name and opens it', async () => {
    createNamedItem.mockResolvedValue({ id: 'new' });
    const onClose = vi.fn();
    render(<CommandPalette open onClose={onClose} />);
    typeIn('Taxes');
    expect(screen.getAllByRole('option')[0]).toHaveTextContent('Create page “Taxes”');
    press('Enter');
    expect(createNamedItem).toHaveBeenCalledWith('page', 'Taxes', '');
    expect(onClose).toHaveBeenCalled();
    await act(async () => undefined);
    expect(nav.goToItem).toHaveBeenCalledWith('new');
  });

  it('creates a task in the Inbox and shows it there', async () => {
    addTask.mockResolvedValue({ id: 't1' });
    render(<CommandPalette open onClose={vi.fn()} />);
    typeIn('Call Ada');
    fireEvent.click(screen.getByRole('option', { name: /Create task “Call Ada”/ }));
    expect(addTask).toHaveBeenCalledWith('Call Ada');
    await act(async () => undefined);
    expect(nav.router.history.push).toHaveBeenCalledWith('/tasks/inbox');
  });

  it('shows the dimmed native extension but leaves it out of the result\'s accessible name; a file keeps its own', async () => {
    search.mockResolvedValue({ items: [hit({ id: 'far', name: 'Budget scan.pdf', type: 'file' })], tasks: [] });
    render(<CommandPalette open onClose={vi.fn()} />);
    typeIn('budget');
    const page = screen.getAllByTestId('palette-row').find((row) => row.textContent?.startsWith('Budget.dpage'));
    expect(page).toBeDefined();
    expect(page).toHaveAccessibleName(expect.not.stringContaining('.dpage'));
    expect(page).toHaveAccessibleName(expect.stringMatching(/^Budget/));
    expect(await screen.findByRole('option', { name: /Budget\s*scan\.pdf/ })).toBeInTheDocument();
  });

  it('offers to create the typed name when nothing matches', () => {
    render(<CommandPalette open onClose={vi.fn()} />);
    typeIn('zzzzzz');
    expect(screen.queryByText('Nothing found.')).toBeNull(); // the typed name can always be created
    expect(screen.getAllByRole('option')[0]).toHaveTextContent('Create page “zzzzzz”');
  });

  it.each([false, true])('says nothing was found above the Create rows (phone: %s)', async (onPhone) => {
    phone.on = onPhone;
    render(<CommandPalette open onClose={vi.fn()} />);
    typeIn('recipe');
    const line = await screen.findByTestId('palette-nothing');
    expect(line).toHaveTextContent('Nothing found for “recipe”');
    const create = screen.getAllByRole('option').find((option) => option.textContent?.includes('Create'));
    expect(create).toBeDefined();
    expect(line.compareDocumentPosition(create as HTMLElement) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('has no "nothing found" line while something matches', async () => {
    render(<CommandPalette open onClose={vi.fn()} />);
    typeIn('budget');
    expect(await screen.findAllByRole('option', { name: /^Budget/ })).not.toHaveLength(0);
    await act(async () => undefined);
    expect(screen.queryByTestId('palette-nothing')).toBeNull();
  });
});

describe('scopes', () => {
  it('Tab and Shift+Tab walk the scopes and keep focus in the field', () => {
    render(<CommandPalette open onClose={vi.fn()} />);
    press('Tab');
    expect(screen.getByRole('tab', { name: /Files/ })).toHaveAttribute('aria-selected', 'true');
    press('Tab');
    press('Tab', { shiftKey: true });
    expect(screen.getByRole('tab', { name: /Files/ })).toHaveAttribute('aria-selected', 'true');
    expect(field()).toHaveFocus();
  });

  it('shows only the Pages results in the Pages scope, with counts on the tabs', () => {
    render(<CommandPalette open onClose={vi.fn()} />);
    typeIn('budget');
    expect(screen.getByRole('tab', { name: /All/ })).toHaveTextContent('2');
    fireEvent.click(screen.getByRole('tab', { name: /Commands/ }));
    expect(screen.queryAllByTestId('palette-row')).toHaveLength(0);
    fireEvent.click(screen.getByRole('tab', { name: /Pages/ }));
    expect(screen.getAllByTestId('palette-row')).toHaveLength(2);
  });

  it('lists the members in People and adds a "from" chip when one is chosen', () => {
    render(<CommandPalette open onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('tab', { name: 'People' }));
    const rows = screen.getAllByTestId('palette-row');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Mila');
    expect(rows[1]).toHaveTextContent('Jelle');
    fireEvent.click(rows[0] as HTMLElement);
    expect(screen.getByTestId('filter-chip')).toHaveTextContent('from Mila');
    expect(screen.getByRole('tab', { name: 'All' })).toHaveAttribute('aria-selected', 'true');
  });
});

describe('filter chips', () => {
  it('turns "pdf from Mila last week" into chips once the words are finished, and sends them to the server', async () => {
    vi.useFakeTimers();
    render(<CommandPalette open onClose={vi.fn()} />);
    typeIn('pdf from Mila last week floor');
    expect(screen.getAllByTestId('filter-chip').map((c) => c.textContent)).toEqual(['PDF', 'from Mila', 'Past 7 days']);
    expect(field()).toHaveValue('floor');
    await act(async () => void (await vi.advanceTimersByTimeAsync(130)));
    expect(search).toHaveBeenCalledWith('w', 'floor', expect.objectContaining({ kinds: ['pdf'], people: ['u2'], modified: 'week' }));
    vi.useRealTimers();
  });

  it('asks the server when only chips are set, so a filter finds items the device has not synced', async () => {
    vi.useFakeTimers();
    render(<CommandPalette open onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('option', { name: 'PDFs' }));
    await act(async () => void (await vi.advanceTimersByTimeAsync(130)));
    expect(search).toHaveBeenCalledWith('w', '', expect.objectContaining({ kinds: ['pdf'] }));
    vi.useRealTimers();
  });

  it('applies "Due soon" as a chip and asks for the tasks due soon', async () => {
    vi.useFakeTimers();
    search.mockResolvedValue({ items: [], tasks: [{ id: 't1', title: 'Pay rent', titleSnippet: 'Pay rent', descriptionSnippet: '', dueDate: '2026-10-22', list: 'l1', listName: 'Chores.dtasks', completed: false }] });
    render(<CommandPalette open onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('option', { name: 'Due soon' }));
    expect(screen.getByTestId('filter-chip')).toHaveTextContent('Due soon');
    await act(async () => void (await vi.advanceTimersByTimeAsync(130)));
    expect(search).toHaveBeenCalledWith('w', '', expect.objectContaining({ due: 'soon' }));
    expect(screen.getByRole('option', { name: /Pay rent/ })).toBeInTheDocument();
    vi.useRealTimers();
  });

  it('takes the last chip back with Backspace in an empty field and removes one with its ×', () => {
    useUIStore.setState({ paletteFilters: { kinds: ['pdf'], people: ['u2'] } });
    render(<CommandPalette open onClose={vi.fn()} />);
    expect(screen.getAllByTestId('filter-chip')).toHaveLength(2);
    press('Backspace');
    expect(screen.getAllByTestId('filter-chip').map((c) => c.textContent)).toEqual(['PDF']);
    fireEvent.click(screen.getByRole('button', { name: 'Remove filter PDF' }));
    expect(screen.queryAllByTestId('filter-chip')).toHaveLength(0);
  });

  it('reads the words of the text the palette was opened with (Home’s field)', () => {
    useUIStore.setState({ paletteQuery: 'pdf floor' });
    render(<CommandPalette open onClose={vi.fn()} />);
    expect(screen.getByTestId('filter-chip')).toHaveTextContent('PDF');
    expect(field()).toHaveValue('floor');
  });
});

describe('server results', () => {
  it('shows name matches in Best match and matches inside documents and tasks in their own group, after a pause', async () => {
    vi.useFakeTimers();
    search.mockResolvedValue({
      items: [hit({}), hit({ id: 'doc', name: 'Notes.pdf', match: 'content', snippet: 'tiles for the <mark>budget</mark>' })],
      tasks: [{ id: 't1', title: 'Budget review', titleSnippet: '<mark>Budget</mark> review', descriptionSnippet: '', dueDate: '', list: 'plan', listName: 'Plan', completed: false }],
    });
    render(<CommandPalette open onClose={vi.fn()} />);

    typeIn('b');
    await act(async () => void (await vi.advanceTimersByTimeAsync(400)));
    expect(search).not.toHaveBeenCalled();

    typeIn('budget');
    expect(search).not.toHaveBeenCalled(); // not before the pause
    await act(async () => void (await vi.advanceTimersByTimeAsync(130)));
    expect(search).toHaveBeenCalledWith('w', 'budget', expect.objectContaining({ include: ['names', 'content', 'tasks', 'rows'], limit: 30 }));
    expect(screen.getByRole('group', { name: 'Best match' })).toHaveTextContent('Budget scan.pdf');
    const inside = screen.getByRole('group', { name: 'Inside pages and files' });
    expect(inside).toHaveTextContent('Notes.pdf');
    expect(within(inside).getByTestId('snippet')).toHaveTextContent('tiles for the budget');
    expect(within(inside).getByText('budget', { selector: 'mark' })).toBeInTheDocument();
    expect(inside).not.toHaveTextContent('Budget review');
    const tasks = screen.getByRole('group', { name: 'Tasks' });
    expect(tasks).toHaveTextContent('Budget review');
    expect(tasks).toHaveTextContent('in Plan');
    vi.useRealTimers();
  });

  it('opens a task result in its list with the task selected', async () => {
    vi.useFakeTimers();
    search.mockResolvedValue({ items: [], tasks: [{ id: 't1', title: 'Pick tiles', titleSnippet: '', descriptionSnippet: '', dueDate: '', list: 'plan', listName: 'Plan', completed: false }] });
    render(<CommandPalette open onClose={vi.fn()} />);
    typeIn('tiles');
    await act(async () => void (await vi.advanceTimersByTimeAsync(130)));
    fireEvent.click(screen.getByRole('option', { name: /Pick tiles/ }));
    expect(nav.router.history.push).toHaveBeenCalledWith('/i/plan');
    vi.useRealTimers();
  });

  it('folds long groups and shows everything inside the palette on ⇧↵', async () => {
    vi.useFakeTimers();
    search.mockResolvedValue({ items: Array.from({ length: 9 }, (_, i) => hit({ id: `h${i}`, name: `Tile guide ${i}.pdf` })), tasks: [] });
    render(<CommandPalette open onClose={vi.fn()} />);
    typeIn('tile');
    await act(async () => void (await vi.advanceTimersByTimeAsync(130)));
    expect(within(screen.getByRole('group', { name: 'Best match' })).getAllByTestId('palette-row')).toHaveLength(5);
    expect(screen.getByRole('button', { name: /Show all 9/ })).toBeInTheDocument();

    press('Enter', { shiftKey: true });
    await act(async () => void (await vi.advanceTimersByTimeAsync(130)));
    expect(search).toHaveBeenLastCalledWith('w', 'tile', expect.objectContaining({ limit: 100 }));
    expect(within(screen.getByRole('group', { name: 'Best match' })).getAllByTestId('palette-row')).toHaveLength(9);
    expect(screen.queryByRole('button', { name: /Show all/ })).toBeNull();
    vi.useRealTimers();
  });

  it('opens on the whole workspace; Search in <folder> is a chip to turn on, and widens by itself when nothing is there', async () => {
    nav.router.state.location.pathname = '/drive/f/Docs';
    vi.useFakeTimers();
    try {
      render(<CommandPalette open onClose={vi.fn()} />);
      expect(screen.queryByTestId('scope-chip')).toBeNull();
      fireEvent.click(screen.getByTestId('scope-chip-off'));
      expect(screen.getByTestId('scope-chip')).toHaveTextContent('Search in Docs');
      typeIn('zzzz');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      expect(search).toHaveBeenCalledWith('w', 'zzzz', expect.objectContaining({ scope: 'Docs' }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      expect(screen.queryByTestId('scope-chip')).toBeNull();
      expect(screen.getByTestId('palette-widened')).toHaveTextContent('Nothing in Docs. Showing the whole workspace.');
      expect(search).toHaveBeenLastCalledWith('w', 'zzzz', expect.not.objectContaining({ scope: 'Docs' }));
      // Nothing anywhere: the plain line joins the widened one.
      expect(screen.getByTestId('palette-nothing')).toHaveTextContent('Nothing found for “zzzz”');
    } finally {
      vi.useRealTimers();
      nav.router.state.location.pathname = '/drive';
    }
  });

  it('keeps only the widened line when the whole workspace has a match', async () => {
    nav.router.state.location.pathname = '/drive/f/Docs';
    search.mockImplementation(async (_w: string, _q: string, request: { scope?: string }) => (request.scope ? { items: [], tasks: [] } : { items: [hit({ id: 'far', name: 'Quartz notes.pdf', path: '/' })], tasks: [] }));
    vi.useFakeTimers();
    try {
      render(<CommandPalette open onClose={vi.fn()} />);
      fireEvent.click(screen.getByTestId('scope-chip-off'));
      typeIn('quartz');
      for (let i = 0; i < 3; i += 1) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(200);
        });
      }
      expect(screen.getByTestId('palette-widened')).toHaveTextContent('Nothing in Docs. Showing the whole workspace.');
      expect(screen.getAllByRole('option').map((option) => option.textContent)).toContainEqual(expect.stringMatching(/^Quartz notes\.pdf/));
      expect(screen.queryByTestId('palette-nothing')).toBeNull();
    } finally {
      vi.useRealTimers();
      nav.router.state.location.pathname = '/drive';
    }
  });

  it('adds a filter chip from the Kind menu', () => {
    render(<CommandPalette open onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /^Kind/ }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'PDF' }));
    expect(screen.getByTestId('filter-chip')).toHaveTextContent('PDF');
  });

  it('never makes a Create row the Enter default while something was found', () => {
    render(<CommandPalette open onClose={vi.fn()} />);
    typeIn('budget');
    const rows = screen.getAllByRole('option');
    expect(rows[0]).toHaveAttribute('aria-selected', 'true');
    expect(rows[0]).not.toHaveTextContent(/^Create/);
    press('Enter');
    expect(createNamedItem).not.toHaveBeenCalled();
    expect(nav.router.history.push).toHaveBeenCalledWith(expect.stringMatching(/^\/i\/budget/));
  });
});
