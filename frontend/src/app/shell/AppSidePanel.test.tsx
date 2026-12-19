/**
 * @file AppSidePanel.test.tsx
 * @description Tests the side panel: the one scroll of a file, a folder and a page (the compact Versions card and its drill-in, activity, tags, no due date, no tabs), hiding it with the bar's toggle, the Info pane of the open item (properties, linked-from), and nothing while closed.
 * Used by: Vitest.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';

const location = { pathname: '/drive' };
vi.mock('@tanstack/react-router', () => ({ useLocation: () => location, useSearch: () => ({}), useRouter: () => ({ history: { push: vi.fn(), back: vi.fn() }, navigate: vi.fn() }) }));
vi.mock('@frameer/shell/useShellMode', () => ({ useIsMobile: () => false, useIsCompact: () => false }));
vi.mock('@/api/homeApi', () => ({ fetchBacklinks: vi.fn(), fetchItemActivity: vi.fn() }));
const version = (id: string, created: string, current = false) => ({ id, created, size: 10, mime: 'application/pdf', label: '', createdBy: 'u9', createdByName: 'Mila', sha: id, current });
vi.mock('@/api/versionsApi', () => ({
  listVersions: vi.fn(async () => [version('v2', '2026-10-05 09:12:00.000Z', true), version('v1', '2026-10-04 17:40:00.000Z'), version('v0', '2026-10-03 11:05:00.000Z')]),
}));
vi.mock('@/api/pageVersionsApi', () => ({ listPageVersions: vi.fn(async () => ({ versions: [{ id: 'current', created: '2026-10-05 09:12:00.000Z', createdBy: 'u8', createdByName: 'Jo', editors: [], kind: 'idle', label: '', size: 1, blocks: 1, textLen: 1, current: true }], next: '' })), CURRENT_VERSION_ID: 'current' }));

const { AppSidePanel, SidePanelContextHeading, SidePanelToggle } = await import('./AppSidePanel');

/** On desktop the tabs and the toggle are in the docked bar above the panel. */
const Panel = () => (
  <>
    <SidePanelContextHeading />
    <SidePanelToggle />
    <AppSidePanel />
  </>
);
const homeApi = await import('@/api/homeApi');
const { useItemsStore } = await import('@/stores/itemsStore');
const { useNavigationStore } = await import('@/stores/navigationStore');
const { useSelectionStore } = await import('@/stores/selectionStore');

beforeEach(() => {
  location.pathname = '/drive';
  useNavigationStore.setState({ sidePanelOpen: true });
  useSelectionStore.getState().clearSelection();
  useItemsStore.getState().applyBulkLoad([makeItem({ id: 'p1', name: 'Plan.dpage', type: 'page' })]);
  vi.mocked(homeApi.fetchBacklinks).mockResolvedValue([]);
  vi.mocked(homeApi.fetchItemActivity).mockResolvedValue({ items: [], nextCursor: null });
});

describe('AppSidePanel', () => {
  it('renders nothing while closed', () => {
    useNavigationStore.setState({ sidePanelOpen: false });
    render(<AppSidePanel />);
    expect(screen.queryByRole('complementary')).toBeNull();
  });

  it('has one scroll and no tabs in the drive, headed by the item', () => {
    render(<Panel />);
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
    expect(screen.getByTestId('side-panel-title')).toHaveTextContent('Info');
    expect(screen.getByText('Select an item to see its details here.')).toBeInTheDocument();
  });

  it('puts the version summary and the latest activity in the Info panel of a selected file', async () => {
    useItemsStore.getState().applyBulkLoad([makeItem({ id: 'f1', name: 'Plan.pdf', type: 'file', mime: 'application/pdf', currentVersion: 'v2', createdBy: 'u9', lastEditedBy: 'u9' })]);
    vi.mocked(homeApi.fetchItemActivity).mockResolvedValue({
      items: [{ id: 'a1', item: 'f1', actor: 'u9', actorName: 'Mila', action: 'renamed', created: '2026-10-11 08:00:00.000Z', data: { name: 'Plan.pdf', type: 'file', parent: '', count: 1, names: ['Plan.pdf'], from: 'Draft.pdf', last: '' } }],
      nextCursor: null,
    });
    useSelectionStore.getState().select({ type: 'file', id: 'f1' });
    render(<Panel />);
    expect(screen.getByTestId('side-panel-title')).toHaveTextContent('Plan');
    expect(await screen.findByTestId('versions-count')).toHaveTextContent('3');
    expect(screen.getAllByTestId('version-summary')).toHaveLength(3);
    expect(await screen.findByText('renamed Draft.pdf to Plan.pdf')).toBeInTheDocument();
    expect(screen.queryByTestId('prop-due')).toBeNull();
    expect(screen.getByRole('button', { name: 'Add tag' })).toBeInTheDocument();
    // "All versions" drills into a page of the panel with a back chevron; the card is not inline.
    fireEvent.click(screen.getByRole('button', { name: /All versions/ }));
    expect(await screen.findByTestId('info-versions')).toBeInTheDocument();
    expect(screen.queryByTestId('prop-versions')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back to Info' }));
    expect(await screen.findByTestId('prop-versions')).toBeInTheDocument();
  });

  it('gives a page the same one scroll as the drive, with versions and activity as sections', async () => {
    location.pathname = '/i/p1';
    render(<Panel />);
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
    expect(screen.getByTestId('side-panel-title')).toHaveTextContent('Plan');
    expect(screen.getByRole('region', { name: 'Info' })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'Activity' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /All versions/ })).toBeInTheDocument();
  });

  it('shows the open item in the Info pane with a link to open it, and its properties', async () => {
    location.pathname = '/i/p1';
    vi.mocked(homeApi.fetchBacklinks).mockResolvedValue([makeItem({ id: 'b1', name: 'Budget.dpage', type: 'page' })]);
    render(<Panel />);
    expect(screen.getAllByText('Plan').length).toBeGreaterThan(0);
    // The item that is already open has no Open button; Share and Download stay.
    expect(screen.queryByRole('link', { name: 'Open' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Share' })).toBeInTheDocument();
    expect(screen.getByTestId('prop-modified')).toBeInTheDocument();
    expect(screen.getByTestId('prop-created')).toBeInTheDocument();
    const linked = await screen.findByTestId('prop-linked-from');
    expect(linked).toHaveTextContent('Budget');
    // Outside Drive the name has no extension.
    expect(screen.getByRole('link', { name: 'Budget' })).toHaveAttribute('href', '/i/b1');
    expect(screen.queryByText('.dpage')).toBeNull();
  });

  it('shows the item’s activity in the Info pane', async () => {
    location.pathname = '/i/p1';
    vi.mocked(homeApi.fetchItemActivity).mockResolvedValue({
      items: [{ id: 'a1', item: 'p1', actor: 'u9', actorName: 'Mila', action: 'renamed', created: '2026-10-11 08:00:00.000Z', data: { name: 'Plan.dpage', type: 'page', parent: '', count: 1, names: ['Plan.dpage'], from: 'Draft.dpage', last: '' } }],
      nextCursor: null,
    });
    render(<Panel />);
    expect(await screen.findByText('renamed Draft to Plan')).toBeInTheDocument();
    expect(screen.getByText('Mila')).toBeInTheDocument();
  });

  it('shows what happened to a task list’s tasks under the prompt when no task is open, with merged changes named, and no tabs', async () => {
    location.pathname = '/i/l1';
    useItemsStore.getState().applyBulkLoad([makeItem({ id: 'l1', name: 'Groceries.dtasks', type: 'tasks' })]);
    vi.mocked(homeApi.fetchItemActivity).mockResolvedValue({
      items: [
        { id: 'a1', item: 'l1', actor: 'u9', actorName: 'Mila', action: 'task_completed', created: '2026-10-11 08:00:00.000Z', data: { count: 1, task: 't1', title: 'Milk', list: 'Groceries.dtasks', steps: ['task_created', 'task_completed'] } },
        { id: 'a2', item: 'l1', actor: 'u9', actorName: 'Mila', action: 'task_assigned', created: '2026-10-11 07:00:00.000Z', data: { count: 1, task: 't2', title: 'Eggs', steps: ['task_assigned'], to: 'Jelle' } },
      ],
      nextCursor: null,
    });
    render(<Panel />);
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.getByText('Select a task')).toBeInTheDocument();
    expect(await screen.findByText('added and completed “Milk”')).toBeInTheDocument();
    expect(screen.getByText('assigned “Eggs” to Jelle')).toBeInTheDocument();
    expect(homeApi.fetchItemActivity).toHaveBeenCalledWith('l1');
  });

  it('hides with the toggle above it and has no close button of its own', () => {
    render(<Panel />);
    expect(screen.queryByRole('button', { name: 'Close side panel' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Hide side panel' }));
    expect(useNavigationStore.getState().sidePanelOpen).toBe(false);
  });
});
