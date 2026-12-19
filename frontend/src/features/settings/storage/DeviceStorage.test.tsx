/**
 * @file DeviceStorage.test.tsx
 * @description Tests the device section of Settings → Storage: file count and size, the download progress, and Remove downloads.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/offline/deviceDeps', () => ({ clearDeviceFiles: vi.fn().mockResolvedValue(undefined), deviceDeps: {} }));
vi.mock('@/api/offlineApi', () => ({ saveOffline: vi.fn().mockResolvedValue(undefined), fetchOfflineMarks: vi.fn(), offlineFilesOf: vi.fn() }));

const { DeviceStorage } = await import('./DeviceStorage');
const { useOfflineStore } = await import('@/stores/offlineStore');
const { clearDeviceFiles } = await import('@/offline/deviceDeps');
const { saveOffline } = await import('@/api/offlineApi');

beforeEach(() => {
  vi.clearAllMocks();
  useOfflineStore.setState({
    marks: { trip: { id: 'trip', workspace: 'w', type: 'folder', name: 'Trip' } },
    usage: { files: 3, bytes: 3 * 1024 * 1024 },
    progress: null,
    running: false,
  });
});

describe('DeviceStorage', () => {
  it('shows what the device keeps', () => {
    render(<DeviceStorage />);
    expect(screen.getByText('3 files · 3.0 MB')).toBeInTheDocument();
    expect(screen.getByText(/turns off Available offline for 1 item\./)).toBeInTheDocument();
  });

  it('shows the download in progress', () => {
    useOfflineStore.setState({ progress: { total: 5, done: 2, bytes: 10 } });
    render(<DeviceStorage />);
    expect(screen.getByRole('status')).toHaveTextContent('Downloading 2 of 5 files…');
  });

  it('removes the downloads and the marks', async () => {
    render(<DeviceStorage />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove downloads' }));
    await waitFor(() => expect(clearDeviceFiles).toHaveBeenCalledTimes(1));
    expect(saveOffline).toHaveBeenCalledWith('trip', false);
    await waitFor(() => expect(useOfflineStore.getState().usage.files).toBe(0));
    expect(screen.getByText(/Make available offline/)).toBeInTheDocument();
  });
});
