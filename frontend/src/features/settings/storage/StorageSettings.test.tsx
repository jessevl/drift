/**
 * @file StorageSettings.test.tsx
 * @description Tests the storage settings: usage against the quota, the breakdown, the largest files with "Show in drive", the trash that still counts with Empty trash and what is being cleared, saving the version retention with its limits, and "Download everything".
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StorageReport } from '@/api/storageApi';
import { ConfirmDeleteModal } from '@/items/ConfirmDeleteModal';
import { kindColor } from '@/items/ui/kindColors';

vi.mock('@/api/storageApi', () => ({ fetchStorage: vi.fn(), saveRetention: vi.fn() }));
vi.mock('@/api/itemsApi', () => ({ emptyTrash: vi.fn() }));
vi.mock('@/api/downloadApi', () => ({ downloadWorkspace: vi.fn() }));
vi.mock('@frameer/shell/AppLink', () => ({ AppLink: ({ href, ...rest }: { href: string }) => <a href={href} {...rest} /> }));

const { StorageSettings } = await import('./StorageSettings');
const api = await import('@/api/storageApi');
const downloads = await import('@/api/downloadApi');
const items = await import('@/api/itemsApi');

/** What jsdom reports for a hex color set through `style`. */
const hex = (value: string) => {
  const probe = document.createElement('i');
  probe.style.background = value;
  return probe.style.background;
};

const REPORT: StorageReport = {
  used: 3 * 1024 ** 3,
  quota: 10 * 1024 ** 3,
  breakdown: [
    { kind: 'video', count: 2, bytes: 2 * 1024 ** 3 },
    { kind: 'images', count: 40, bytes: 512 * 1024 ** 2 },
  ],
  trash: { kind: 'trash', count: 3, bytes: 1024 ** 2 },
  largest: [{ id: 'big', name: 'holiday.mp4', size: 1024 ** 3, mime: 'video/mp4', parent: 'trip' }],
  clearing: { kind: 'clearing', count: 0, bytes: 0 },
  pageHistory: { kind: 'pageHistory', count: 2, bytes: 2 * 1024 ** 2 },
  retention: { keep: 20, days: 30, pageDays: 365, keepAllPages: false },
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.fetchStorage).mockResolvedValue(REPORT);
});

describe('StorageSettings', () => {
  it('shows usage against the quota, the kinds and the trash', async () => {
    render(<StorageSettings workspaceId="w1" />);
    expect(await screen.findByText('7.0 GB')).toBeInTheDocument();
    expect(screen.getByText('/ 10 GB')).toBeInTheDocument();
    expect(screen.getByText('30% used')).toBeInTheDocument();
    expect(screen.getByRole('meter', { name: 'Space used' })).toHaveAttribute('aria-valuenow', String(2 * 1024 ** 3 + 512 * 1024 ** 2 + 3 * 1024 ** 2)); // the bar's own parts: what the kinds and the trash add up to
    expect(within(screen.getByRole('list', { name: /^Storage by kind$/ })).getByText('Video')).toBeInTheDocument();
    expect(screen.getByText('40 items')).toBeInTheDocument();
    expect(screen.getByTestId('stat-trash')).toHaveTextContent('In the trash');
    expect(within(screen.getByRole('list', { name: /^Storage by kind$/ })).getByText('In the trash')).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: /^Storage figures$/ })).getAllByRole('listitem')).toHaveLength(4);
  });

  it('splits the meter by kind in the icon colors', async () => {
    render(<StorageSettings workspaceId="w1" />);
    const meter = await screen.findByRole('meter', { name: 'Space used' });
    expect((within(meter).getByLabelText(/^Video:/) as HTMLElement).style.background).toBe(hex(kindColor('video')));
    expect((within(meter).getByLabelText(/^Images:/) as HTMLElement).style.background).toBe(hex(kindColor('images')));
    expect(within(meter).getAllByTestId('bar-segment')).toHaveLength(4); // video, images, the page history and the trash
    expect(meter).toHaveAccessibleDescription(/Video 2\.0 GB, Images 512 MB/);
  });

  it('says in words when the quota is nearly used up', async () => {
    vi.mocked(api.fetchStorage).mockResolvedValue({ ...REPORT, used: 9.7 * 1024 ** 3 });
    render(<StorageSettings workspaceId="w1" />);
    expect(await screen.findByText('97% used, almost full')).toBeInTheDocument();
    expect(document.querySelector('.fr-pill')).toHaveAttribute('data-level', 'critical');
  });

  it('says "No limit" without a quota', async () => {
    vi.mocked(api.fetchStorage).mockResolvedValue({ ...REPORT, quota: 0 });
    render(<StorageSettings workspaceId="w1" />);
    expect(await screen.findByText('No limit')).toBeInTheDocument();
  });

  it('says that the trash still counts, and empties it after asking', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.mocked(items.emptyTrash).mockResolvedValue(3);
      render(
        <>
          <StorageSettings workspaceId="w1" />
          <ConfirmDeleteModal />
        </>,
      );
      expect(await screen.findByTestId('free-trash')).toHaveTextContent('3 items, still counts');
      expect(screen.getByTestId('free-trash')).toHaveTextContent('1.0 MB');
      expect(screen.getByText(/count towards your storage while they are in the trash/)).toBeInTheDocument();
      expect(screen.queryByTestId('free-clearing')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Empty trash' }));
      expect(items.emptyTrash).not.toHaveBeenCalled();

      const none = { kind: 'trash', count: 0, bytes: 0 };
      vi.mocked(api.fetchStorage).mockResolvedValue({ ...REPORT, trash: none, clearing: { kind: 'clearing', count: 3, bytes: 1024 ** 2 } });
      fireEvent.click(within(screen.getByRole('dialog', { name: 'Empty the trash?' })).getByRole('button', { name: 'Empty trash' }));
      expect(await screen.findByTestId('free-clearing')).toHaveTextContent('1.0 MB');
      expect(items.emptyTrash).toHaveBeenCalledWith('w1');
      expect(screen.queryByTestId('free-trash')).toBeNull();

      vi.mocked(api.fetchStorage).mockResolvedValue({ ...REPORT, used: 2 * 1024 ** 3, trash: none });
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      expect(screen.queryByTestId('storage-free')).toBeNull();
      expect(screen.getByText('20% used')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the trash and says so when emptying fails', async () => {
    vi.mocked(items.emptyTrash).mockRejectedValue(new Error('down'));
    render(
      <>
        <StorageSettings workspaceId="w1" />
        <ConfirmDeleteModal />
      </>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Empty trash' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Empty the trash?' })).getByRole('button', { name: 'Empty trash' }));
    await waitFor(() => expect(within(screen.getByTestId('free-trash')).getByRole('button', { name: 'Empty trash' })).toBeEnabled());
    expect(screen.getByTestId('free-trash')).toBeInTheDocument();
  });

  it('links the largest files to their folder', async () => {
    render(<StorageSettings workspaceId="w1" />);
    const link = await screen.findByRole('link', { name: 'Show holiday.mp4 in drive' });
    expect(link).toHaveAttribute('href', '/drive/f/trip');
  });

  it('saves the retention and refuses values outside the limits', async () => {
    vi.mocked(api.saveRetention).mockResolvedValue();
    render(<StorageSettings workspaceId="w1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Change version history' }));
    const keep = screen.getByLabelText('Versions to keep');
    fireEvent.change(keep, { target: { value: '0' } });
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(keep, { target: { value: '50' } });
    fireEvent.change(screen.getByLabelText('Days to keep'), { target: { value: '90' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.saveRetention).toHaveBeenCalledWith('w1', { keep: 50, days: 90, pageDays: 365, keepAllPages: false }));
  });

  it('shows the page history slice and saves its cap, which "Keep all" switches off', async () => {
    vi.mocked(api.saveRetention).mockResolvedValue();
    render(<StorageSettings workspaceId="w1" />);
    expect(within(await screen.findByRole('list', { name: /^Storage by kind$/ })).getByText('Page history')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Change version history' }));
    const pageDays = screen.getByLabelText('Page history length (days)');
    fireEvent.change(pageDays, { target: { value: '10' } });
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(pageDays, { target: { value: '180' } });
    fireEvent.click(screen.getByLabelText('Keep all page history'));
    expect(pageDays).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.saveRetention).toHaveBeenCalledWith('w1', { keep: 20, days: 30, pageDays: 180, keepAllPages: true }));
  });

  it('reports a failed load', async () => {
    vi.mocked(api.fetchStorage).mockRejectedValue(new Error('down'));
    render(<StorageSettings workspaceId="w1" />);
    expect(await screen.findByText('Could not load the storage report.')).toBeInTheDocument();
  });

  it('downloads the whole workspace from "Download everything (.zip)" and says what is in the zip', async () => {
    render(<StorageSettings workspaceId="w1" />);
    const button = await screen.findByRole('button', { name: 'Download everything (.zip)' });
    expect(screen.getByText(/The trash and older versions are not in it/)).toBeInTheDocument();
    expect(downloads.downloadWorkspace).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(downloads.downloadWorkspace).toHaveBeenCalledWith('w1');
    expect(downloads.downloadWorkspace).toHaveBeenCalledTimes(1);
  });
});
