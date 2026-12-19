/**
 * @file LinkedFolderView.test.tsx
 * @description Tests the linked-folder view: the read-only line, listing and paging a directory, navigating into a folder, previewing a file through the viewers, Copy into Drive through the destination picker, name search, and the owners-only "Who can see this".
 * Used by: Vitest.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LinkedEntry } from '@/api/linkedApi';
import { useDestinationPickerStore } from '@/stores/destinationPickerStore';
import { useLinkedStore } from '@/stores/linkedStore';
import { useWorkspaceStore, type WorkspaceWithRole } from '@/stores/workspaceStore';
import { LinkedFolderView } from './LinkedFolderView';

const api = vi.hoisted(() => ({ fetchLinkedFolders: vi.fn(), fetchLinkedPage: vi.fn(), searchLinked: vi.fn(), openLinked: vi.fn(), fetchLinkedToken: vi.fn(), fetchLinkedAccess: vi.fn(), saveLinkedAccess: vi.fn() }));
const copy = vi.hoisted(() => vi.fn());
const navigate = vi.hoisted(() => vi.fn());
vi.mock('@/api/linkedApi', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/linkedApi')>()), ...api }));
vi.mock('@/api/linkedCopy', () => ({ copyLinkedIntoDrive: copy }));
vi.mock('@/api/membersApi', () => ({ fetchMembers: vi.fn().mockResolvedValue([]) }));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigate }));
vi.mock('@/items/preview/FileViewer', () => ({ FileViewer: ({ item }: { item: { id: string; name: string } }) => <div data-testid="viewer">{item.name}</div> }));

// jsdom has no layout: give elements the size of a desktop stage so the virtualizer sees a window.
beforeAll(() => {
  for (const [name, value] of [['offsetHeight', 600], ['offsetWidth', 1000], ['clientWidth', 1000]] as const) {
    Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get: () => value });
  }
});
afterAll(() => {
  for (const name of ['offsetHeight', 'offsetWidth', 'clientWidth']) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name];
});

const folder = (name: string, path = name): LinkedEntry => ({ name, path, type: 'folder', size: 0, modified: '2026-11-01T10:00:00Z', mime: '' });
const file = (name: string, path = name, mime = 'text/plain'): LinkedEntry => ({ name, path, type: 'file', size: 2048, modified: '2026-11-01T10:00:00Z', mime });
const index = { indexing: false, indexedAt: '', count: 0, truncated: false };

function setRole(role: 'owner' | 'member') {
  const workspace: WorkspaceWithRole = { id: 'w1', name: 'Team', owner: 'u', isPersonal: false, storageUsed: 0, rootCount: 0, role };
  useWorkspaceStore.setState({ currentWorkspaceId: 'w1', currentWorkspace: workspace });
}

beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockReset());
  copy.mockReset();
  navigate.mockReset();
  api.fetchLinkedFolders.mockResolvedValue([{ name: 'media', readOnly: true, index }]);
  api.fetchLinkedToken.mockResolvedValue('tok');
  api.openLinked.mockResolvedValue(undefined);
  api.fetchLinkedPage.mockResolvedValue({ entries: [folder('docs'), file('a.txt'), file('pic.png', 'pic.png', 'image/png')], total: 3, offset: 0 });
  useLinkedStore.setState({ workspace: null, folders: [], tokens: {} });
  useDestinationPickerStore.getState().close();
  setRole('owner');
});

describe('LinkedFolderView', () => {
  it('says it is read-only and lists the directory as rows', async () => {
    render(<LinkedFolderView name="media" path="" />);
    expect(screen.getByTestId('linked-readonly')).toHaveTextContent("Read-only. Lives on the server's disk.");
    const rows = await screen.findAllByTestId('linked-row');
    expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining('docs'), expect.stringContaining('a.txt'), expect.stringContaining('pic.png')]);
    expect(api.fetchLinkedPage).toHaveBeenCalledWith('w1', 'media', { path: '', sort: { by: 'name', dir: 'asc' }, offset: 0, limit: 100 });
    expect(api.openLinked).toHaveBeenCalledWith('w1', 'media');
    // Nothing here can change the disk: no rename, delete, upload or share.
    expect(screen.queryByRole('button', { name: /rename|delete|upload|share|move/i })).toBeNull();
  });

  it('opens a folder through the route and the trail goes back', async () => {
    render(<LinkedFolderView name="media" path="docs/deep" />);
    await screen.findAllByTestId('linked-row');
    expect(api.fetchLinkedPage).toHaveBeenCalledWith('w1', 'media', expect.objectContaining({ path: 'docs/deep' }));
    fireEvent.click(within(screen.getAllByTestId('linked-row')[0] as HTMLElement).getByRole('button', { name: 'docs' }));
    expect(navigate).toHaveBeenCalledWith({ to: '/drive/linked/$name', params: { name: 'media' }, search: { path: 'docs' } });
    fireEvent.click(screen.getByRole('button', { name: 'Up' }));
    expect(navigate).toHaveBeenLastCalledWith({ to: '/drive/linked/$name', params: { name: 'media' }, search: { path: 'docs' } });
  });

  it('pages: the next page loads when the end is near and is appended', async () => {
    api.fetchLinkedPage.mockResolvedValueOnce({ entries: [file('f1'), file('f2')], total: 3, offset: 0 }).mockResolvedValueOnce({ entries: [file('f3')], total: 3, offset: 2 });
    render(<LinkedFolderView name="media" path="" />);
    await waitFor(() => expect(screen.getAllByTestId('linked-row')).toHaveLength(3));
    expect(api.fetchLinkedPage).toHaveBeenLastCalledWith('w1', 'media', expect.objectContaining({ offset: 2 }));
  });

  it('renders only a window of rows for a long listing and asks for the next page near the end', async () => {
    const page = (offset: number) => Array.from({ length: 100 }, (_, i) => file(`f${String(offset + i).padStart(5, '0')}.txt`));
    api.fetchLinkedPage.mockImplementation((_w: string, _n: string, q: { offset: number }) => Promise.resolve({ entries: page(q.offset), total: 5000, offset: q.offset }));
    render(<LinkedFolderView name="media" path="" />);
    const rows = await screen.findAllByTestId('linked-row');
    expect(rows.length).toBeGreaterThan(5);
    expect(rows.length).toBeLessThan(40);
    // Far from the end nothing more is asked for; scrolling to the end of the 100 loaded rows asks for the next page.
    expect(api.fetchLinkedPage).toHaveBeenCalledTimes(1);
    const scroller = screen.getByTestId('linked-rows').closest('section') as HTMLElement;
    scroller.scrollTop = 100 * 52 - 600;
    fireEvent.scroll(scroller);
    await waitFor(() => expect(api.fetchLinkedPage).toHaveBeenCalledWith('w1', 'media', expect.objectContaining({ offset: 100 })));
  });

  it('previews a file through the viewers', async () => {
    render(<LinkedFolderView name="media" path="" />);
    fireEvent.click(await screen.findByRole('button', { name: 'a.txt' }));
    expect(await screen.findByTestId('viewer')).toHaveTextContent('a.txt');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByTestId('viewer')).toHaveTextContent('pic.png');
  });

  it('re-sorts from the server when the sort changes', async () => {
    render(<LinkedFolderView name="media" path="" />);
    await screen.findAllByTestId('linked-row');
    fireEvent.click(screen.getByRole('button', { name: /switch to descending/ }));
    await waitFor(() => expect(api.fetchLinkedPage).toHaveBeenLastCalledWith('w1', 'media', expect.objectContaining({ sort: { by: 'name', dir: 'desc' } })));
  });

  it('copies an entry into the Drive folder the person chooses', async () => {
    render(<LinkedFolderView name="media" path="" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Copy docs into Drive' }));
    const picker = useDestinationPickerStore.getState();
    expect(picker.open).toBe(true);
    expect(picker.mode).toBe('choose');
    picker.onChoose?.('folder1');
    expect(copy).toHaveBeenCalledWith('w1', 'media', 'docs', 'folder1');
  });

  it('searches names after typing stops', async () => {
    api.searchLinked.mockResolvedValue([file('c.txt', 'docs/deep/c.txt')]);
    render(<LinkedFolderView name="media" path="" />);
    await screen.findAllByTestId('linked-row');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'c.t' } });
    await waitFor(() => expect(api.searchLinked).toHaveBeenCalledWith('w1', 'media', 'c.t'));
    const row = await screen.findByTestId('linked-row');
    expect(row).toHaveTextContent('c.txt');
    expect(row).toHaveTextContent('docs/deep');
  });

  it('offers "Who can see this" to owners only', async () => {
    api.fetchLinkedAccess.mockResolvedValue([]);
    const { unmount } = render(<LinkedFolderView name="media" path="" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Who can see this' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    unmount();
    setRole('member');
    render(<LinkedFolderView name="media" path="" />);
    await screen.findAllByTestId('linked-row');
    expect(screen.queryByRole('button', { name: 'Who can see this' })).toBeNull();
  });

  it('says so when the folder is not shared with the person', async () => {
    api.fetchLinkedFolders.mockResolvedValue([]);
    api.fetchLinkedPage.mockRejectedValue(new Error('404'));
    render(<LinkedFolderView name="media" path="" />);
    expect(await screen.findByText('Folder not available')).toBeInTheDocument();
  });

  it('shows tiles with the server thumbnail for images', async () => {
    render(<LinkedFolderView name="media" path="" />);
    await screen.findAllByTestId('linked-row');
    fireEvent.click(screen.getByRole('button', { name: 'Show as tiles' }));
    const tiles = await screen.findAllByTestId('linked-tile');
    expect(tiles).toHaveLength(3);
    await waitFor(() => expect(tiles[2]?.querySelector('img')).toHaveAttribute('src', '/api/linked/w1/media/thumb?path=pic.png&v=m&t=tok'));
  });
});
