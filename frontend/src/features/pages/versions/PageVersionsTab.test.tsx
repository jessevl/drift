/**
 * @file PageVersionsTab.test.tsx
 * @description Tests the page Versions tab: the list with the current row on top, the authors and the character delta, Save version, the restore question and its call, delete, preview, and the restore banner other editors see.
 * Used by: Vitest.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';
import type { PageVersion } from '@/api/pageVersionsApi';

const navigate = vi.fn();
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigate }));
vi.mock('@/api/pageVersionsApi', () => ({
  listPageVersions: vi.fn(),
  saveNamedVersion: vi.fn(),
  labelPageVersion: vi.fn(),
  deletePageVersion: vi.fn(),
  restorePageVersion: vi.fn(),
}));
// The comparison pulls in CodeMirror; it is not opened here.
vi.mock('./PageCompare', () => ({ default: () => null }));

const { PageVersionsTab } = await import('./PageVersionsTab');
const { RestoreBanner } = await import('@/items/versions/RestoreBanner');
const api = await import('@/api/pageVersionsApi');
const { usePageVersionStore } = await import('@/stores/pageVersionStore');
const { useAuthStore } = await import('@/stores/authStore');

const version = (id: string, over: Partial<PageVersion> = {}): PageVersion => ({
  id,
  created: '2026-01-01 10:00:00.000Z',
  createdBy: 'u1',
  createdByName: 'Mila',
  editors: [{ id: 'u1', name: 'Mila' }],
  kind: 'auto',
  label: '',
  size: 900,
  blocks: 3,
  textLen: 100,
  current: false,
  ...over,
});
const LIST: PageVersion[] = [
  version('current', { kind: 'current', current: true, textLen: 220, blocks: 4 }),
  version('v2', { textLen: 200, editors: [{ id: 'u1', name: 'Mila' }, { id: 'u2', name: 'Jo' }], label: 'Before review', kind: 'named' }),
  version('v1', { textLen: 120 }),
];
const page = makeItem({ id: 'p1', name: 'Budget.dpage', type: 'page' });

beforeEach(() => {
  vi.clearAllMocks();
  usePageVersionStore.setState({ preview: null, comparing: null, focus: null });
  vi.mocked(api.listPageVersions).mockResolvedValue({ versions: LIST, next: '' });
});

describe('PageVersionsTab for a whiteboard', () => {
  const board = makeItem({ id: 'b1', name: 'Plan.dboard', type: 'whiteboard' });

  it('counts elements, offers no text comparison, and previews a snapshot in the shared store', async () => {
    render(<PageVersionsTab item={board} />);
    const rows = await screen.findAllByTestId('page-version-row');
    expect(rows).toHaveLength(3);
    expect(rows[1]).toHaveTextContent('3 elements');
    expect(screen.queryByRole('button', { name: /Compare the version/ })).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: /Preview the version/ })[0] as HTMLElement);
    expect(usePageVersionStore.getState().preview).toMatchObject({ itemId: 'b1' });
  });
});

describe('PageVersionsTab', () => {
  it('lists the current version first, then the snapshots with authors, label and the net character change', async () => {
    render(<PageVersionsTab item={page} />);
    const rows = await screen.findAllByTestId('page-version-row');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('Current');
    expect(rows[0]).toHaveTextContent('+20 chars');
    expect(rows[0]).toHaveTextContent('4 blocks');
    expect(rows[1]).toHaveTextContent('Before review');
    expect(rows[1]).toHaveTextContent('Mila, Jo');
    expect(rows[1]).toHaveTextContent('+80 chars');
    expect(rows[2]).toHaveTextContent('Mila');
    expect(rows[0]?.querySelector('button')).toBeNull(); // nothing to do with the current version itself
  });

  it('embedded in the Info panel it groups by day and opens a card for the selected snapshot', async () => {
    vi.mocked(api.labelPageVersion).mockResolvedValue(version('v2', { label: 'Reviewed' }));
    render(<PageVersionsTab item={page} embedded />);
    const rows = await screen.findAllByTestId('page-version-row');
    expect(rows).toHaveLength(3);
    expect(screen.getAllByRole('heading', { level: 3 }).length).toBeGreaterThan(0);
    expect(rows[0]).toHaveTextContent('Current');
    expect(rows[1]).toHaveTextContent('Before review');
    // Preview, Compare and Restore are on the row (shown on hover); the current version has none.
    expect(rows[0]?.querySelectorAll('button')).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: /^Compare the version from/ })).toHaveLength(2);
    expect(screen.queryByTestId('version-card')).toBeNull();
    fireEvent.click(rows[1]?.querySelector('button[aria-expanded]') as HTMLElement);
    const input = screen.getByLabelText(/^Name for the version from/);
    fireEvent.change(input, { target: { value: 'Reviewed' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(api.labelPageVersion).toHaveBeenCalledWith('p1', 'v2', 'Reviewed'));
    vi.mocked(api.restorePageVersion).mockResolvedValue('rp1');
    fireEvent.click(screen.getByRole('button', { name: 'Restore this version' }));
    await waitFor(() => expect(api.restorePageVersion).toHaveBeenCalledWith('p1', 'v2'));
  });

  it('restores at once (the toast offers Undo) and keeps the list fresh', async () => {
    vi.mocked(api.restorePageVersion).mockResolvedValue('rp1');
    render(<PageVersionsTab item={page} />);
    await screen.findAllByTestId('page-version-row');
    const [restore] = screen.getAllByRole('button', { name: /^Restore the version from/ });
    fireEvent.click(restore as HTMLElement);
    await waitFor(() => expect(api.restorePageVersion).toHaveBeenCalledWith('p1', 'v2'));
    await waitFor(() => expect(api.listPageVersions).toHaveBeenCalledTimes(2));
  });

  it('saves a named version of the page as it is now', async () => {
    vi.mocked(api.saveNamedVersion).mockResolvedValue(version('v3', { label: 'Milestone', kind: 'named' }));
    render(<PageVersionsTab item={page} />);
    await screen.findAllByTestId('page-version-row');
    fireEvent.click(screen.getByRole('button', { name: 'Save version' }));
    const input = screen.getByLabelText('Version name');
    fireEvent.change(input, { target: { value: 'Milestone' } });
    fireEvent.submit(input.closest('form') as HTMLFormElement);
    await waitFor(() => expect(api.saveNamedVersion).toHaveBeenCalledWith('p1', 'Milestone'));
  });

  it('saves a version without a name under the time it was saved, and says so', async () => {
    vi.mocked(api.saveNamedVersion).mockResolvedValue(version('v4', { label: 'Saved', kind: 'named' }));
    render(<PageVersionsTab item={page} />);
    await screen.findAllByTestId('page-version-row');
    // The first press opens the name field next to the button; pressing the same button again saves with the default name.
    fireEvent.click(screen.getByRole('button', { name: 'Save version' }));
    expect(screen.getByLabelText('Version name')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save version' }));
    await waitFor(() => expect(api.saveNamedVersion).toHaveBeenCalledWith('p1', expect.stringMatching(/^Saved /)));
  });

  it('names an automatic version', async () => {
    vi.mocked(api.labelPageVersion).mockResolvedValue(version('v1', { label: 'First draft', kind: 'named' }));
    render(<PageVersionsTab item={page} />);
    await screen.findAllByTestId('page-version-row');
    const buttons = screen.getAllByRole('button', { name: /^Name the version from/ });
    fireEvent.click(buttons[0] as HTMLElement);
    const input = screen.getByLabelText(/^Name for the version from/);
    fireEvent.change(input, { target: { value: 'First draft' } });
    fireEvent.submit(input.closest('form') as HTMLFormElement);
    await waitFor(() => expect(api.labelPageVersion).toHaveBeenCalledWith('p1', 'v1', 'First draft'));
  });

  it('asks before deleting a version', async () => {
    vi.mocked(api.deletePageVersion).mockResolvedValue();
    render(<PageVersionsTab item={page} />);
    await screen.findAllByTestId('page-version-row');
    fireEvent.click(screen.getAllByRole('button', { name: /^Delete the version from/ })[0] as HTMLElement);
    expect(api.deletePageVersion).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Delete version' }));
    await waitFor(() => expect(api.deletePageVersion).toHaveBeenCalledWith('p1', 'v2'));
  });

  it('opens the preview of a version on the page', async () => {
    render(<PageVersionsTab item={page} />);
    await screen.findAllByTestId('page-version-row');
    fireEvent.click(screen.getAllByRole('button', { name: /^Preview the version from/ })[0] as HTMLElement);
    expect(usePageVersionStore.getState().preview).toMatchObject({ itemId: 'p1', version: { id: 'v2' } });
    expect(navigate).toHaveBeenCalledWith({ to: '/i/p1' });
  });

  it('says so when the history cannot be loaded', async () => {
    vi.mocked(api.listPageVersions).mockRejectedValue(new Error('down'));
    render(<PageVersionsTab item={page} />);
    expect(await screen.findByText('Could not load the versions.')).toBeInTheDocument();
  });
});

describe('RestoreBanner', () => {
  const now = () => new Date().toISOString().replace('T', ' ');
  const restored = (by: string) => makeItem({ id: 'p1', type: 'page', meta: { restored: { at: now(), by, byName: 'Mila', version: 'Before review' } } });

  it('tells another open editor about a restore', () => {
    useAuthStore.setState({ user: { id: 'me' } as never });
    // Opened first, restored after: the banner only counts restores while the page is open.
    const { rerender } = render(<RestoreBanner item={makeItem({ id: 'p1', type: 'page' })} />);
    expect(screen.queryByText(/Restored to/)).toBeNull();
    rerender(<RestoreBanner item={restored('someone-else')} />);
    expect(screen.getByText('Restored to “Before review” by Mila.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(/Restored to/)).toBeNull();
  });

  it('stays quiet for the person who restored', () => {
    useAuthStore.setState({ user: { id: 'me' } as never });
    render(<RestoreBanner item={restored('me')} />);
    expect(screen.queryByText(/Restored to/)).toBeNull();
  });
});
