/**
 * @file CompassSettings.test.tsx
 * @description Tests Settings › Compass on the settings kit: the state row and Test, the address row that opens in place, the feature switches with their progress, the AI use statistics (tiles and bars per function, the period, and the line for a Compass that does not count), and the person's own "Show AI text".
 * Used by: Vitest.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ClientResponseError } from 'pocketbase';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompassSettings as Settings, CompassUsage } from '@/api/compassApi';

vi.mock('@frameer/components', async (importOriginal) => ({ ...(await importOriginal<object>()), toastError: vi.fn(), toastSuccess: vi.fn() }));
vi.mock('./PeopleFacesSlot', () => ({ PeopleFacesSlot: () => null }));
vi.mock('@/api/compassApi', () => ({ fetchCompassSettings: vi.fn(), saveCompassSettings: vi.fn(), testCompass: vi.fn(), compassCatchUp: vi.fn(), fetchCompassUsage: vi.fn(), fetchAiFeatures: vi.fn(async () => ({ features: [], pending: false })) }));

const api = await import('@/api/compassApi');
const { CompassSettings } = await import('./CompassSettings');
const { useCompassStore } = await import('@/stores/compassStore');

const connected: Settings = {
  url: 'http://compass:8040',
  tokenSet: true,
  locked: false,
  state: 'connected',
  error: '',
  version: '0.2.0',
  device: 'cpu',
  features: [
    { id: 'meaning', on: true, supported: true, switch: true },
    { id: 'rewrite', on: false, supported: true, switch: true },
    { id: 'faces', on: true, supported: true, switch: false },
  ],
  progress: { meaning: { done: 3, total: 3 } },
  night: { start: 1, end: 6 },
};

const counters = (requests: number, compute: number) => ({ requests, ok: requests, errors: 0, rejected: 0, cached: 2, compute_s: compute, latency: { count: requests, sum_ms: 0, mean_ms: 0, p50_ms: 420, p95_ms: 2100, p99_ms: 3000 } });
const usage: CompassUsage = {
  app: 'drift',
  windows: {
    '24h': { total: counters(12, 40), functions: { 'embed/text': counters(10, 30), 'text/rewrite': counters(2, 10), speak: counters(0, 0) } },
    '7d': { total: counters(0, 0), functions: {} },
  },
};

beforeEach(() => {
  vi.mocked(api.fetchCompassSettings).mockReset().mockResolvedValue(connected);
  vi.mocked(api.saveCompassSettings).mockReset().mockResolvedValue(connected);
  vi.mocked(api.testCompass).mockReset().mockResolvedValue({ ok: true, version: '0.2.0', device: 'cpu', ms: 12 });
  vi.mocked(api.fetchCompassUsage).mockReset().mockResolvedValue(usage);
  useCompassStore.setState({ hideAi: false });
});

describe('CompassSettings', () => {
  it('shows the state, tests the saved connection and switches a feature', async () => {
    render(<CompassSettings />);
    expect(await screen.findByTestId('compass-state')).toHaveTextContent('Connected');
    fireEvent.click(screen.getByTestId('compass-test'));
    expect(await screen.findByTestId('compass-test-result')).toHaveTextContent('Answers · Compass 0.2.0 on cpu · 12 ms');
    expect(api.testCompass).toHaveBeenCalledWith(undefined);

    fireEvent.click(within(screen.getByTestId('compass-feature-rewrite')).getByRole('switch'));
    await waitFor(() => expect(api.saveCompassSettings).toHaveBeenCalledWith('', { off: [] }));
    expect(screen.queryByTestId('compass-feature-faces')).toBeNull();
  });

  it('opens the address row, tests what was typed and saves it', async () => {
    render(<CompassSettings />);
    fireEvent.click(await screen.findByRole('button', { name: /Address/ }));
    const form = screen.getByRole('form', { name: 'Compass address' });
    fireEvent.change(within(form).getByLabelText('Address'), { target: { value: 'http://other:8040' } });
    fireEvent.change(within(form).getByLabelText('Token'), { target: { value: 'secret' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Test' }));
    await waitFor(() => expect(api.testCompass).toHaveBeenCalledWith({ url: 'http://other:8040', token: 'secret' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.saveCompassSettings).toHaveBeenCalledWith('', { url: 'http://other:8040', token: 'secret' }));
  });

  it('shows what Drift asked of Compass, per function, for the chosen period', async () => {
    render(<CompassSettings />);
    expect(await screen.findByTestId('usage-requests')).toHaveTextContent('12');
    expect(screen.getByTestId('usage-latency')).toHaveTextContent('420 ms');
    const bars = screen.getByRole('list', { name: 'Compute per function' });
    expect(within(bars).getAllByRole('listitem').map((bar) => bar.textContent)).toEqual([expect.stringContaining('Search by meaning'), expect.stringContaining('Rewrite with AI')]);
    fireEvent.click(screen.getByRole('radio', { name: '7 days' }));
    expect(screen.getByTestId('compass-usage-empty')).toHaveTextContent('in the last 7 days');
  });

  it('says so when Compass does not count its use, and hides AI text for this person', async () => {
    vi.mocked(api.fetchCompassUsage).mockRejectedValue(new ClientResponseError({ status: 404, response: { message: 'This Compass does not count its use', data: {} } }));
    const setHideAi = vi.fn();
    useCompassStore.setState({ setHideAi });
    render(<CompassSettings />);
    expect(await screen.findByTestId('compass-usage-none')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('switch', { name: 'Show AI text' }));
    expect(setHideAi).toHaveBeenCalledWith(true);
  });

  it('shows no features or use while Compass is not set up', async () => {
    vi.mocked(api.fetchCompassSettings).mockResolvedValue({ ...connected, url: '', tokenSet: false, state: 'off' });
    render(<CompassSettings />);
    expect(await screen.findByTestId('compass-state')).toHaveTextContent('Not set up');
    expect(within(screen.getByRole('form', { name: 'Compass address' })).getByLabelText('Address')).toBeVisible();
    expect(screen.queryByTestId('compass-usage')).toBeNull();
    expect(screen.queryByTestId('compass-feature-meaning')).toBeNull();
    expect(api.fetchCompassUsage).not.toHaveBeenCalled();
  });
});
