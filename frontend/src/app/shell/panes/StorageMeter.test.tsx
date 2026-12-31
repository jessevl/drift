/**
 * @file StorageMeter.test.tsx
 * @description Tests the Drive pane's storage meter: the used bytes at once, then the quota and the bar split by kind with tooltips from the storage report, the trash included; it is read again when an upload ends or finds the storage full; no quota reads "used" alone.
 * Used by: Vitest.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StorageReport } from '@/api/storageApi';

const fetchStorage = vi.fn();
vi.mock('@/api/storageApi', () => ({ fetchStorage: (...args: unknown[]) => fetchStorage(...args) }));

const { StorageMeter } = await import('./StorageMeter');
const { useUploadStore } = await import('@/stores/uploadStore');

const GB = 1024 ** 3;
const kind = (name: string, bytes: number) => ({ kind: name, count: 1, bytes });
const report = (over: Partial<StorageReport> = {}): StorageReport => ({
  used: 3 * GB,
  quota: 10 * GB,
  breakdown: [kind('images', 2 * GB), kind('documents', GB / 2), kind('video', GB / 4), kind('native', GB / 8), kind('audio', 0)],
  trash: kind('trash', 0),
  clearing: kind('clearing', 0),
  pageHistory: kind('pageHistory', 0),
  largest: [],
  retention: { keep: 10, days: 30, pageDays: 365, keepAllPages: false },
  ...over,
});

beforeEach(() => {
  fetchStorage.mockReset();
});

describe('StorageMeter', () => {
  it('shows the bytes the workspace carries until the report arrives', () => {
    fetchStorage.mockReturnValue(new Promise(() => undefined));
    render(<StorageMeter workspaceId="w" storageUsed={GB} />);
    expect(screen.getByTestId('storage-meter')).toHaveTextContent('1.0 GB used');
    expect(screen.queryByRole('meter')).toBeNull();
  });

  it('draws the quota bar split by kind with the hovered kind replacing the line, no legend text', async () => {
    fetchStorage.mockResolvedValue(report());
    render(<StorageMeter workspaceId="w" storageUsed={GB} />);
    const meter = await screen.findByRole('meter', { name: 'Space used' });
    expect(meter).toHaveAttribute('aria-valuemax', String(10 * GB));
    expect(screen.getByTestId('storage-meter')).toHaveTextContent('3.0 GB of 10 GB used');
    expect(screen.queryByRole('list')).toBeNull();
    const segments = screen.getAllByTestId('bar-segment');
    expect(segments).toHaveLength(4); // the empty audio kind is left out
    expect(segments[0]).toHaveAttribute('aria-label', 'Images: 2.0 GB');
    expect(segments[0]).toHaveAttribute('tabindex', '0');
    fireEvent.mouseEnter(segments[0] as HTMLElement);
    expect(screen.getByTestId('storage-meter')).toHaveTextContent('Images 2.0 GB');
    expect(screen.getByTestId('storage-meter')).not.toHaveTextContent('used');
    fireEvent.mouseLeave(segments[0] as HTMLElement);
    expect(screen.getByTestId('storage-meter')).toHaveTextContent('3.0 GB of 10 GB used');
    fireEvent.focus(segments[1] as HTMLElement);
    expect(screen.getByTestId('storage-meter')).toHaveTextContent('Documents 512 MB');
    expect(meter).toHaveAccessibleDescription('Images 2.0 GB, Documents 512 MB, Video 256 MB, Pages and tasks 128 MB');
  });

  it('counts the trash and what is being cleared as taken', async () => {
    fetchStorage.mockResolvedValue(report({ trash: kind('trash', GB), clearing: kind('clearing', GB / 2) }));
    render(<StorageMeter workspaceId="w" storageUsed={GB} />);
    expect(await screen.findByLabelText('In the trash: 1.0 GB')).toBeInTheDocument();
    expect(screen.getByLabelText('Being cleared: 512 MB')).toBeInTheDocument();
  });

  it('reads the report again when an upload finds the storage full, and when it ends', async () => {
    fetchStorage.mockResolvedValue(report());
    render(<StorageMeter workspaceId="w" storageUsed={GB} />);
    await screen.findByRole('meter');
    const before = fetchStorage.mock.calls.length;
    fetchStorage.mockResolvedValue(report({ used: 10 * GB }));
    act(() => useUploadStore.getState().setHold('full'));
    await vi.waitFor(() => expect(screen.getByTestId('storage-meter')).toHaveTextContent('10 GB of 10 GB used'));
    act(() => useUploadStore.getState().setHold(null));
    await vi.waitFor(() => expect(fetchStorage).toHaveBeenCalledTimes(before + 2));
  });

  it('reads "used" alone when the workspace has no quota', async () => {
    fetchStorage.mockResolvedValue(report({ quota: 0 }));
    render(<StorageMeter workspaceId="w" storageUsed={GB} />);
    await screen.findByRole('meter');
    expect(screen.getByTestId('storage-meter')).toHaveTextContent('3.0 GB used');
    expect(screen.getByTestId('storage-meter')).not.toHaveTextContent(' of ');
  });

  it('keeps the plain line when the report cannot be loaded', async () => {
    fetchStorage.mockRejectedValue(new Error('offline'));
    render(<StorageMeter workspaceId="w" storageUsed={GB} />);
    await vi.waitFor(() => expect(fetchStorage).toHaveBeenCalled());
    expect(screen.getByTestId('storage-meter')).toHaveTextContent('1.0 GB used');
    expect(screen.queryByRole('meter')).toBeNull();
  });
});
