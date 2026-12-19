/**
 * @file PhotoFoldersSection.test.tsx
 * @description Tests Settings › Photos, Folders in Photos: the default row with no remove button, the rows of chosen folders with their path and a labelled remove button, Add folder opening the folder picker and saving the chosen id after the shown ones, removing a folder saving the rest, the line that says what it means, and members seeing the list without the controls.
 * Used by: Vitest.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ fetchPhotoFolders: vi.fn(), savePhotoFolders: vi.fn(), subscribeToPhotoFolders: vi.fn(() => () => undefined) }));
vi.mock('@/api/photoFoldersApi', () => api);
vi.mock('@frameer/components', async (importOriginal) => ({ ...(await importOriginal<typeof import('@frameer/components')>()), toastSuccess: vi.fn(), toastError: vi.fn() }));

import type { PhotoFolders } from '@/api/photoFoldersApi';
import { useDestinationPickerStore } from '@/stores/destinationPickerStore';
import { usePhotoFoldersStore } from '@/stores/photoFoldersStore';
import { useWorkspaceStore } from '@/stores/workspaceStore';
import { PhotoFoldersSection } from './PhotoFoldersSection';

const photos = { id: 'f1', name: 'Photos', path: 'Photos' };
const family = { id: 'f2', name: 'Family', path: 'Archive / Family' };
const body = (over: Partial<PhotoFolders> = {}): PhotoFolders => ({ folders: [photos], isDefault: true, canManage: true, ...over });

beforeEach(() => {
  useWorkspaceStore.setState({ currentWorkspaceId: 'w1' });
  usePhotoFoldersStore.setState({ workspace: '', loaded: false, folders: [], isDefault: true, canManage: false });
  api.fetchPhotoFolders.mockReset();
  api.savePhotoFolders.mockReset();
});
afterEach(cleanup);

describe('PhotoFoldersSection', () => {
  it('shows the default Photos folder without a remove button and says what it means', async () => {
    api.fetchPhotoFolders.mockResolvedValue(body());
    render(<PhotoFoldersSection />);
    expect(await screen.findByText('Folders in Photos')).toBeTruthy();
    expect(screen.getByText('Photos shows photos and videos in these folders and their subfolders.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
  });

  it('lists chosen folders with their place and removes one by saving the rest', async () => {
    api.fetchPhotoFolders.mockResolvedValue(body({ folders: [photos, family], isDefault: false }));
    api.savePhotoFolders.mockResolvedValue(body({ folders: [photos], isDefault: false }));
    render(<PhotoFoldersSection />);
    expect(await screen.findByText('Archive / Family')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Family' }));
    await waitFor(() => expect(api.savePhotoFolders).toHaveBeenCalledWith('w1', ['f1']));
  });

  it('Add folder opens the picker and saves the folder it returns after the shown ones', async () => {
    api.fetchPhotoFolders.mockResolvedValue(body());
    api.savePhotoFolders.mockResolvedValue(body({ folders: [photos, family], isDefault: false }));
    render(<PhotoFoldersSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add folder' }));
    const picker = useDestinationPickerStore.getState();
    expect(picker.open && picker.mode === 'choose').toBe(true);
    picker.onChoose?.('f2');
    await waitFor(() => expect(api.savePhotoFolders).toHaveBeenCalledWith('w1', ['f1', 'f2']));
    expect(await screen.findByText('Archive / Family')).toBeTruthy();
  });

  it('shows members the list without Add folder or remove', async () => {
    api.fetchPhotoFolders.mockResolvedValue(body({ folders: [photos, family], isDefault: false, canManage: false }));
    render(<PhotoFoldersSection />);
    expect(await screen.findByText('Archive / Family')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add folder' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
    expect(screen.getByText('Only the workspace owner can change this.')).toBeTruthy();
  });

  it('explains an empty list and offers Add folder', async () => {
    api.fetchPhotoFolders.mockResolvedValue(body({ folders: [] }));
    render(<PhotoFoldersSection />);
    expect(await screen.findByText(/There is no Photos folder yet/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add folder' })).toBeTruthy();
  });
});
