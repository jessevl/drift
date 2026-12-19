/**
 * @file configStore.test.ts
 * @description Tests the config store: parsing /api/config, the safe defaults, offline behavior and the storage key.
 * @vitest-environment jsdom
 */
import { ClientResponseError } from 'pocketbase';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/api', () => ({ pb: { baseURL: 'http://server' } }));

import { CONFIG_STORAGE_KEY, useConfigStore } from './configStore';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  localStorage.clear();
  useConfigStore.setState({ config: { version: '', serverName: '', registrationOpen: false, features: [] }, isLoading: true, error: null });
});

afterEach(() => vi.unstubAllGlobals());

describe('fetchConfig', () => {
  it('reads version, registration and features from the server', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ version: '1.2.3', registrationOpen: true, features: ['unsplash', 7] }));
    vi.stubGlobal('fetch', fetchMock);
    await useConfigStore.getState().fetchConfig();
    expect(fetchMock).toHaveBeenCalledWith('http://server/api/config');
    expect(useConfigStore.getState()).toMatchObject({ config: { version: '1.2.3', serverName: '', registrationOpen: true, features: ['unsplash'] }, isLoading: false, error: null });
  });

  it('treats registration as closed unless the server says it is open', async () => {
    expect(useConfigStore.getState().config.registrationOpen).toBe(false);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ version: '1', registrationOpen: 'yes' })));
    await useConfigStore.getState().fetchConfig();
    expect(useConfigStore.getState().config.registrationOpen).toBe(false);
  });

  it('records an error for a failed response and keeps the previous config', async () => {
    useConfigStore.setState({ config: { version: '1', serverName: '', registrationOpen: true, features: [] } });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({}, 500)));
    await useConfigStore.getState().fetchConfig();
    expect(useConfigStore.getState().error).toContain('500');
    expect(useConfigStore.getState().config.registrationOpen).toBe(true);
  });

  it('stays quiet and keeps the cached config when offline', async () => {
    useConfigStore.setState({ config: { version: '1', serverName: '', registrationOpen: true, features: [] } });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new ClientResponseError({ status: 0, originalError: new TypeError('Failed to fetch') })));
    await useConfigStore.getState().fetchConfig();
    expect(useConfigStore.getState()).toMatchObject({ error: null, isLoading: false, config: { registrationOpen: true } });
  });
});

describe('persistence', () => {
  it('caches only the config object, under drift-config', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ version: '2', registrationOpen: true, features: [] })));
    await useConfigStore.getState().fetchConfig();
    expect(CONFIG_STORAGE_KEY).toBe('drift-config');
    const stored: { state: Record<string, unknown> } = JSON.parse(localStorage.getItem(CONFIG_STORAGE_KEY) ?? '{"state":{}}');
    expect(Object.keys(stored.state)).toEqual(['config']);
  });
});
