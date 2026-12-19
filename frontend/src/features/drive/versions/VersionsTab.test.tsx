/**
 * @file VersionsTab.test.tsx
 * @description Tests the Versions tab: the list with its numbers, author and Current pill, download and restore, labelling, and the messages for non-files.
 * Used by: Vitest.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useToastStore } from '@frameer/components';
import { makeItem } from '@/test-utils/items';
import type { FileVersion } from '@/api/versionsApi';

const location = { pathname: '/i/f1' };
vi.mock('@tanstack/react-router', () => ({ useLocation: () => location }));
vi.mock('@/api/downloadApi', () => ({ downloadOne: vi.fn() }));
vi.mock('@/api/blobsApi', () => ({ fetchBlobTokens: vi.fn(async (shas: string[]) => Object.fromEntries(shas.map((sha) => [sha, `tok-${sha}`]))) }));
vi.mock('@/api/versionsApi', () => ({ listVersions: vi.fn(), restoreVersion: vi.fn(), labelVersion: vi.fn() }));

const { VersionsTab } = await import('./VersionsTab');
const versionsApi = await import('@/api/versionsApi');
const downloadApi = await import('@/api/downloadApi');
const { useItemsStore } = await import('@/stores/itemsStore');
const { useSelectionStore } = await import('@/stores/selectionStore');
const { useQuickLookStore } = await import('@/stores/quickLookStore');

const version = (id: string, over: Partial<FileVersion> = {}): FileVersion => ({
  id, created: '2026-01-01 00:00:00.000Z', size: 2048, mime: 'text/plain', label: '', createdBy: 'u', createdByName: 'Ada', sha: id, current: false, ...over,
});
const LIST = [version('v2', { current: true }), version('v1', { label: 'Signed' })];

beforeEach(() => {
  vi.clearAllMocks();
  location.pathname = '/i/f1';
  useSelectionStore.setState({ selected: {} });
  useItemsStore.getState().applyBulkLoad([makeItem({ id: 'f1', name: 'contract.pdf', type: 'file', currentVersion: 'v2' })]);
  vi.mocked(versionsApi.listVersions).mockResolvedValue(LIST);
});

describe('VersionsTab', () => {
  it('lists the versions newest first, numbered, with author, size and the Current pill', async () => {
    render(<VersionsTab />);
    const rows = await screen.findAllByTestId('version-row');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Version 2');
    expect(rows[0]).toHaveTextContent('Current');
    expect(rows[0]).toHaveTextContent('Ada');
    expect(rows[0]).toHaveTextContent('2.0 KB');
    expect(rows[1]).toHaveTextContent('Version 1');
    expect(rows[1]).toHaveTextContent('Signed');
    expect(screen.queryByRole('button', { name: 'Restore version 2' })).toBeNull();
    expect(screen.getByText('contract')).toBeInTheDocument();
  });

  it('downloads a version, and previews one in Quick Look as of that version', async () => {
    render(<VersionsTab />);
    await screen.findAllByTestId('version-row');
    fireEvent.click(screen.getByRole('button', { name: 'Download version 1' }));
    expect(downloadApi.downloadOne).toHaveBeenCalledWith('f1', 'v1');
    fireEvent.click(screen.getByRole('button', { name: 'Preview version 1' }));
    const { items, open } = useQuickLookStore.getState();
    expect(open).toBe(true);
    expect(items[0]).toMatchObject({ id: 'f1', currentVersion: 'v1' });
  });

  it('embedded in the Info panel it groups the versions by day, opens a card for the selected one and restores from the hover action', async () => {
    vi.mocked(versionsApi.restoreVersion).mockResolvedValue([version('v3', { current: true }), ...LIST.map((v) => ({ ...v, current: false }))]);
    render(<VersionsTab embedded />);
    const rows = await screen.findAllByTestId('version-row');
    expect(rows).toHaveLength(2);
    expect(screen.getByRole('heading', { level: 3, name: /^1 Jan/ })).toBeInTheDocument();
    expect(rows[0]).toHaveTextContent('Current');
    expect(rows[1]).toHaveTextContent('Signed');
    // Nothing is selected: no card, no Download button. Selecting a row opens its card with the label field and the actions.
    expect(screen.queryByTestId('version-card')).toBeNull();
    fireEvent.click(rows[1]?.querySelector('button[aria-expanded]') as HTMLElement);
    const card = screen.getByTestId('version-card');
    expect(card).toContainElement(screen.getByLabelText('Label for version 1'));
    fireEvent.click(screen.getByRole('button', { name: 'Download version 1' }));
    expect(downloadApi.downloadOne).toHaveBeenCalledWith('f1', 'v1');
    // Restore is also on the row itself (shown on hover), and never on the current version.
    expect(screen.queryByRole('button', { name: 'Restore version 2' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Restore version 1' }));
    // It acts at once (no question) and the toast offers Undo.
    await waitFor(() => expect(versionsApi.restoreVersion).toHaveBeenCalledWith('f1', 'v1'));
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(useToastStore.getState().toasts.some((t) => t.message === 'Restored v1 as the newest' && t.onUndo)).toBe(true));
  });

  it('embedded, every row is told apart and two can be picked for the comparison', async () => {
    vi.mocked(versionsApi.listVersions).mockResolvedValue([version('v2', { current: true, size: 2560, created: '2026-01-02 10:30:00.000Z' }), version('v1', { size: 2048 })]);
    render(<VersionsTab embedded />);
    const rows = await screen.findAllByTestId('version-row');
    expect(rows[0]).toHaveTextContent('Version 2');
    expect(rows[0]).toHaveTextContent('Ada');
    expect(rows[0]).toHaveTextContent('2.5 KB · +512 B');
    expect(rows[1]).toHaveTextContent('Version 1');
    expect(rows[1]).toHaveTextContent('2.0 KB · First version');
    expect(screen.getByText('Tick two to compare')).toBeInTheDocument();
    const compare = screen.getByRole('button', { name: 'Compare selected' });
    expect(compare).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Pick version 1 to compare' }));
    expect(screen.getByText('Pick one more')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Pick version 2 to compare' }));
    expect(compare).toBeEnabled();
  });

  it('compares two picked versions of a text file', async () => {
    useItemsStore.getState().applyBulkLoad([makeItem({ id: 'f1', name: 'notes.md', type: 'file', mime: 'text/markdown', currentVersion: 'v2' })]);
    render(<VersionsTab />);
    await screen.findAllByTestId('version-row');
    const compare = screen.getByRole('button', { name: 'Compare selected' });
    expect(compare).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select version 1 to compare' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select version 2 to compare' }));
    expect(compare).toBeEnabled();
  });

  it('compares two versions of a picture side by side', async () => {
    useItemsStore.getState().applyBulkLoad([makeItem({ id: 'f1', name: 'cover.jpg', type: 'file', mime: 'image/jpeg', currentVersion: 'v2' })]);
    render(<VersionsTab />);
    await screen.findAllByTestId('version-row');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select version 1 to compare' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select version 2 to compare' }));
    fireEvent.click(screen.getByRole('button', { name: 'Compare selected' }));
    const compare = await screen.findByTestId('version-compare');
    const pictures = await within(compare).findAllByRole('img');
    expect(pictures.map((img) => img.getAttribute('alt'))).toEqual(['Version 1', 'Version 2']);
    expect(pictures[0]).toHaveAttribute('src', '/api/blobs/v1?t=tok-v1');
    expect(compare).toHaveTextContent('Ada');
  });

  it('says what changed between two versions of a file it cannot show', async () => {
    vi.mocked(versionsApi.listVersions).mockResolvedValue([version('v2', { current: true, size: 5120, createdByName: 'Bo' }), version('v1', { size: 2048 })]);
    render(<VersionsTab />);
    await screen.findAllByTestId('version-row');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select version 1 to compare' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select version 2 to compare' }));
    fireEvent.click(screen.getByRole('button', { name: 'Compare selected' }));
    const compare = await screen.findByTestId('version-compare');
    expect(compare).toHaveTextContent('Version 2 is 3.0 KB bigger than version 1, saved by Bo.');
  });

  it('restores an old version and shows the list the server returns', async () => {
    const restored = [version('v3', { current: true }), ...LIST.map((v) => ({ ...v, current: false }))];
    vi.mocked(versionsApi.restoreVersion).mockResolvedValue(restored);
    render(<VersionsTab />);
    await screen.findAllByTestId('version-row');
    // The restore moves the item to the new version everywhere, so the tab asks the server for the list again.
    vi.mocked(versionsApi.listVersions).mockResolvedValue(restored);
    fireEvent.click(screen.getByRole('button', { name: 'Restore version 1' }));
    await waitFor(() => expect(screen.getAllByTestId('version-row')).toHaveLength(3));
    expect(versionsApi.restoreVersion).toHaveBeenCalledWith('f1', 'v1');
  });

  it('labels a version', async () => {
    vi.mocked(versionsApi.labelVersion).mockResolvedValue(LIST);
    render(<VersionsTab />);
    await screen.findAllByTestId('version-row');
    fireEvent.click(screen.getByRole('button', { name: 'Label version 2' }));
    const input = screen.getByLabelText('Label for version 2');
    fireEvent.change(input, { target: { value: 'Final' } });
    fireEvent.submit(input.closest('form') as HTMLFormElement);
    await waitFor(() => expect(versionsApi.labelVersion).toHaveBeenCalledWith('f1', 'v2', 'Final'));
  });

  it('explains itself for items that are not files and when nothing is selected', () => {
    location.pathname = '/drive';
    const { unmount } = render(<VersionsTab />);
    expect(screen.getByText('Select a file to see its versions.')).toBeInTheDocument();
    unmount();
    location.pathname = '/i/p1';
    useItemsStore.getState().applyBulkLoad([makeItem({ id: 'p1', type: 'page' })]);
    render(<VersionsTab />);
    expect(screen.getByText('Versions are kept for uploaded files.')).toBeInTheDocument();
    expect(versionsApi.listVersions).not.toHaveBeenCalled();
  });

  it('says so when the list cannot be loaded', async () => {
    vi.mocked(versionsApi.listVersions).mockRejectedValue(new Error('down'));
    render(<VersionsTab />);
    expect(await screen.findByText('Could not load the versions.')).toBeInTheDocument();
  });
});
