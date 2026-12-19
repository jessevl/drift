/**
 * @file PhotosSettings.test.tsx
 * @description Tests Settings › Photos: the cards in order (Folders in Photos, then the People slot), the place pack's size shown before anything is downloaded, the language choice changing that size, progress while installing, remove and retry, the owner-only controls, the street-service address and the map background.
 * Used by: Vitest.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  fetchPacks: vi.fn(),
  fetchPhotosSettings: vi.fn(),
  startPackDownload: vi.fn(),
  removePack: vi.fn(),
  savePhotosSettings: vi.fn(),
}));
vi.mock('@/api/photoFoldersApi', () => ({ fetchPhotoFolders: vi.fn(async () => ({ folders: [], isDefault: true, canManage: false })), savePhotoFolders: vi.fn(), subscribeToPhotoFolders: vi.fn(() => () => undefined) }));
vi.mock('@/api/packsApi', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/packsApi')>()), ...api }));
vi.mock('@frameer/components', async (importOriginal) => ({ ...(await importOriginal<typeof import('@frameer/components')>()), toastSuccess: vi.fn(), toastError: vi.fn() }));

import type { PackInfo, PhotosSettings as Settings } from '@/api/packsApi';
import { PhotosSettings } from './PhotosSettings';

const MB = 1024 * 1024;
const pack = (over: Partial<PackInfo> = {}): PackInfo => ({
  name: 'places',
  title: 'More places, in your language',
  description: 'GeoNames: towns over 1,000 people and local names',
  version: '2026-11-10',
  licence: 'CC BY 4.0',
  attribution: 'Place names: GeoNames (geonames.org), CC BY 4.0',
  languages: ['de', 'fr'],
  files: [
    { name: 'cities1000.zip', size: 11 * MB },
    { name: 'alternateNamesV2.zip', size: 195 * MB, needs: 'languages', transient: true },
  ],
  state: 'available',
  options: {},
  bytes: 0,
  done: 0,
  total: 0,
  ...over,
});
const settings = (over: Partial<Settings> = {}): Settings => ({ canManage: true, service: { enabled: false, url: '', kind: 'nominatim' }, basemap: { mode: 'osm' }, ...over });

beforeEach(() => {
  Object.values(api).forEach((fn) => fn.mockReset());
  api.fetchPhotosSettings.mockResolvedValue(settings());
  api.fetchPacks.mockResolvedValue({ packs: [pack()], offlineDir: false, mirror: false });
});
afterEach(cleanup);

describe('PhotosSettings', () => {
  it('shows People first (a slot), then Place names and Map, with the built-in names and the pack size before any download', async () => {
    render(<PhotosSettings />);
    const headings = await screen.findAllByRole('heading', { level: 2 });
    expect(headings.map((h) => h.textContent)).toEqual(['Place names', 'Map']);
    expect(screen.getByText('Cities, regions and countries')).toBeInTheDocument();
    expect(screen.getByText('Built in')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Download · 11 MB' })).toBeInTheDocument();
    expect(api.startPackDownload).not.toHaveBeenCalled(); // Drift never downloads on its own
  });

  it('adds the languages to the size and starts the download only on the click', async () => {
    api.startPackDownload.mockResolvedValue(pack({ state: 'installing', total: 206 * MB }));
    render(<PhotosSettings />);
    fireEvent.click(await screen.findByRole('button', { name: /Names in other languages/ }));
    const languages = screen.getByRole('list', { name: 'Languages' });
    fireEvent.click(within(languages).getByLabelText('German'));
    const button = screen.getByRole('button', { name: 'Download · 206 MB' });
    fireEvent.click(button);
    await waitFor(() => expect(api.startPackDownload).toHaveBeenCalledWith('places', ['de']));
  });

  it('shows progress while installing', async () => {
    api.fetchPacks.mockResolvedValue({ packs: [pack({ state: 'installing', done: 50 * MB, total: 100 * MB })], offlineDir: false, mirror: false });
    render(<PhotosSettings />);
    const bar = await screen.findByRole('progressbar', { name: 'More places, in your language download' });
    expect(bar).toHaveAttribute('aria-valuenow', '50');
    expect(screen.getByText('50 MB of 100 MB')).toBeInTheDocument();
  });

  it('lets the owner remove an installed pack and says which languages it has', async () => {
    api.fetchPacks.mockResolvedValue({ packs: [pack({ state: 'installed', options: { languages: ['de'] }, bytes: 12 * MB })], offlineDir: false, mirror: false });
    api.removePack.mockResolvedValue(pack());
    render(<PhotosSettings />);
    expect(await screen.findByText(/Installed · de/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(api.removePack).toHaveBeenCalledWith('places'));
  });

  it('says why an install failed and offers to try again', async () => {
    api.fetchPacks.mockResolvedValue({ packs: [pack({ state: 'failed', error: 'cities1000.zip does not match its pinned SHA-256' })], offlineDir: false, mirror: false });
    render(<PhotosSettings />);
    expect(await screen.findByRole('alert')).toHaveTextContent('does not match its pinned SHA-256');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('offers the server folder when files were placed there', async () => {
    api.fetchPacks.mockResolvedValue({ packs: [pack({ offlineFiles: ['cities1000.zip'] })], offlineDir: true, mirror: false });
    render(<PhotosSettings />);
    expect(await screen.findByRole('button', { name: 'Install from the server folder' })).toBeInTheDocument();
  });

  it('shows a member only what is built in, and no controls', async () => {
    api.fetchPhotosSettings.mockResolvedValue(settings({ canManage: false, service: { enabled: true } }));
    api.fetchPacks.mockRejectedValue(new Error('403'));
    render(<PhotosSettings />);
    expect(await screen.findByText(/Only the server owner can download more places/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Download/ })).toBeNull();
    expect(screen.queryByLabelText(/Street and landmark names/)).toBeNull();
    expect(screen.getByLabelText('OpenStreetMap', { exact: false })).toBeDisabled();
    expect(screen.getByText('Only the server owner can change the map.')).toBeInTheDocument();
  });

  it('saves the street service address with its kind and says what is sent', async () => {
    api.savePhotosSettings.mockResolvedValue(settings({ service: { enabled: true, url: 'https://nominatim.example.lan', kind: 'photon' } }));
    render(<PhotosSettings />);
    fireEvent.click(await screen.findByRole('button', { name: /Street and landmark names/ }));
    const input = screen.getByLabelText('Street and landmark names from your own service (optional)');
    expect(screen.getByText(/rounded to about 100 m/)).toBeInTheDocument();
    fireEvent.change(input, { target: { value: ' https://nominatim.example.lan ' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Photon' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[0] as HTMLElement);
    await waitFor(() => expect(api.savePhotosSettings).toHaveBeenCalledWith({ service: { url: 'https://nominatim.example.lan', kind: 'photon' } }));
  });

  it('offers OpenStreetMap (the default, with its privacy note) or the offline outline, and saves the choice', async () => {
    api.savePhotosSettings.mockResolvedValue(settings({ basemap: { mode: 'outline' } }));
    render(<PhotosSettings />);
    const radios = await screen.findAllByRole('radio');
    expect(radios).toHaveLength(2);
    expect(radios[0]).toBeChecked();
    expect(screen.getByText(/load the map images from openstreetmap\.org/)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Outline only (offline)', { exact: false }));
    await waitFor(() => expect(api.savePhotosSettings).toHaveBeenCalledWith({ basemap: { mode: 'outline' } }));
  });
});
