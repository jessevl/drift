/**
 * @file ItemPicker.test.tsx
 * @description Tests the link/embed picker: picking a recent item, the preview pane following the highlight, and "Create page “q”" returning the new item to the caller.
 * Used by: Vitest.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';

const search = vi.fn();
const createNamedItem = vi.fn();
const searchTasks = vi.fn();
const createInboxTask = vi.fn();
const meList = vi.fn();
vi.mock('@/api/homeApi', () => ({ fetchMeList: (...args: unknown[]) => meList(...args) }));
vi.mock('@/api/searchApi', () => ({ searchItemNames: (...args: unknown[]) => search(...args), searchWorkspace: (...args: unknown[]) => searchTasks(...args) }));
vi.mock('@/app/shell/createTask', () => ({ createInboxTask: (...args: unknown[]) => createInboxTask(...args) }));
vi.mock('@/app/shell/createNamed', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/app/shell/createNamed')>()), createNamedItem: (...args: unknown[]) => createNamedItem(...args) }));

const { ItemPicker } = await import('./ItemPicker');
const { useItemsStore } = await import('@/stores/itemsStore');
const { useWorkspaceStore } = await import('@/stores/workspaceStore');

const typeIn = (value: string) => fireEvent.change(screen.getByRole('combobox'), { target: { value } });

beforeEach(() => {
  vi.clearAllMocks();
  search.mockResolvedValue([]);
  searchTasks.mockResolvedValue({ items: [], tasks: [] });
  meList.mockResolvedValue([]);
  useItemsStore.getState().applyBulkLoad([makeItem({ id: 'a', name: 'Alpha.dpage' }), makeItem({ id: 'b', name: 'Beta.dpage' })]);
  useWorkspaceStore.setState({ currentWorkspaceId: 'w' });
});

describe('ItemPicker', () => {
  it('lists recent items, shows the highlighted one in the preview pane, and picks on Enter', () => {
    const onPick = vi.fn();
    const onClose = vi.fn();
    render(<ItemPicker title="Link" onPick={onPick} onClose={onClose} />);
    expect(screen.getByTestId('item-preview-pane')).not.toBeEmptyDOMElement();
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' });
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalled();
  });

  it('adds the files the server lists as recent, which this device does not sync', async () => {
    meList.mockResolvedValue([{ item: makeItem({ id: 'scan', name: 'Scan.pdf', type: 'file', updated: '2099-01-01 00:00:00.000Z' }), lastOpened: '2026-10-22 08:00:00.000Z', location: '' }]);
    render(<ItemPicker title="Link" onPick={vi.fn()} onClose={vi.fn()} />);
    expect((await screen.findAllByText('Scan')).length).toBeGreaterThan(0);
  });

  it('offers to create the typed name and hands the new item back', async () => {
    createNamedItem.mockResolvedValue(makeItem({ id: 'new', name: 'Taxes.dpage' }));
    const onPick = vi.fn();
    render(<ItemPicker title="Link" onPick={onPick} onClose={vi.fn()} />);
    typeIn('Taxes');
    fireEvent.click(await screen.findByRole('button', { name: /Create page “Taxes”/ }));
    await waitFor(() => expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: 'new' })));
    expect(createNamedItem).toHaveBeenCalledWith('page', 'Taxes');
  });

  it('does not offer to create a name an item already has, nor kinds the picker does not accept', async () => {
    search.mockResolvedValue([{ id: 'a', name: 'Alpha.dpage', type: 'page', parent: '', path: '/', icon: '', color: '', match: 'name' }]);
    const { rerender } = render(<ItemPicker title="Link" onPick={vi.fn()} onClose={vi.fn()} />);
    typeIn('alpha');
    await screen.findByRole('option', { name: /Alpha/ });
    expect(screen.queryByText(/^Create/)).toBeNull();
    rerender(<ItemPicker title="Link" types={['file']} onPick={vi.fn()} onClose={vi.fn()} />);
    typeIn('zzz');
    expect(screen.queryByText(/^Create/)).toBeNull();
  });

  it('with onPickTask, finds single tasks and picks one', async () => {
    searchTasks.mockResolvedValue({ items: [], tasks: [{ id: 't1', title: 'Pay rent', titleSnippet: '', descriptionSnippet: '', dueDate: '', list: 'inbox', listName: 'Inbox', completed: false }] });
    const onPickTask = vi.fn();
    const onPick = vi.fn();
    render(<ItemPicker title="Link" onPick={onPick} onPickTask={onPickTask} onClose={vi.fn()} />);
    typeIn('rent');
    fireEvent.click(await screen.findByRole('button', { name: /Pay rent/ }));
    expect(onPickTask).toHaveBeenCalledWith(expect.objectContaining({ id: 't1', list: 'inbox' }));
    expect(onPick).not.toHaveBeenCalled();
    expect(searchTasks).toHaveBeenCalledWith('w', 'rent', expect.objectContaining({ include: ['tasks'] }));
  });

  it('with onPickTask, creates a task from the typed text and hands it back', async () => {
    createInboxTask.mockResolvedValue({ id: 'new', title: 'Call Ada', list: 'inbox', listName: 'Inbox', completed: false });
    const onPickTask = vi.fn();
    render(<ItemPicker title="Link" onPick={vi.fn()} onPickTask={onPickTask} onClose={vi.fn()} />);
    typeIn('Call Ada');
    fireEvent.click(await screen.findByRole('button', { name: /Create task “Call Ada”/ }));
    await waitFor(() => expect(onPickTask).toHaveBeenCalledWith(expect.objectContaining({ id: 'new' })));
    expect(createInboxTask).toHaveBeenCalledWith('Call Ada');
  });

  it('does not offer tasks or Create task without onPickTask', async () => {
    render(<ItemPicker title="Link" onPick={vi.fn()} onClose={vi.fn()} />);
    typeIn('Call Ada');
    await screen.findByRole('button', { name: /Create page/ });
    expect(screen.queryByText(/^Create task “/)).toBeNull();
    expect(searchTasks).not.toHaveBeenCalled();
  });

  it('names a hit, its place and a task\'s list without native extensions, whatever type a hit carries', async () => {
    useItemsStore.getState().applyBulkLoad([makeItem({ id: 'f', name: 'Recipes.dpage', type: 'folder' }), makeItem({ id: 'p', name: 'Pancakes.dpage', parent: 'f', path: '/f/' })]);
    search.mockResolvedValue([{ id: 'odd', name: 'Website relaunch.dtasks', type: 'folder', parent: 'f', path: '/f/', icon: '', color: '', match: 'name' }]);
    searchTasks.mockResolvedValue({ items: [], tasks: [{ id: 't', title: 'Relaunch plan', list: 'l', listName: 'Website relaunch.dtasks', completed: false }] });
    render(<ItemPicker title="Link" onPick={vi.fn()} onClose={vi.fn()} onPickTask={vi.fn()} />);
    typeIn('relaunch');
    expect(await screen.findByText('Task · Website relaunch')).toBeInTheDocument();
    const list = screen.getByRole('listbox');
    await waitFor(() => expect(list).toHaveTextContent('Website relaunch'));
    expect(list.textContent).not.toMatch(/\.dtasks|\.dpage/);
  });

  it('driven by the page, tells how many rows match once the search has settled', async () => {
    const onMatches = vi.fn();
    const { rerender } = render(<ItemPicker title="Link" onPick={vi.fn()} onClose={vi.fn()} driven={{ query: 'Alp', register: vi.fn(), onMatches }} />);
    await waitFor(() => expect(onMatches).toHaveBeenCalledWith('Alp', 1));
    rerender(<ItemPicker title="Link" onPick={vi.fn()} onClose={vi.fn()} driven={{ query: 'zzz qq', register: vi.fn(), onMatches }} />);
    await waitFor(() => expect(onMatches).toHaveBeenCalledWith('zzz qq', 0));
  });
});

