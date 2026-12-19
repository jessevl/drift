/**
 * @file useConnectionStatus.test.tsx
 * @description Tests the connection hook: browser online and offline events, the backend health check, and the reconnect callback.
 * Used by: Vitest.
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useConnectionStatus } from './useConnectionStatus';

vi.mock('@/api', () => ({ pb: { baseURL: 'https://drift.test' } }));

let healthy = true;

beforeEach(() => {
  healthy = true;
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      if (!healthy) throw new TypeError('Failed to fetch');
      return { ok: true } as Response;
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useConnectionStatus', () => {
  it('is online when the browser and the backend are', async () => {
    const { result } = renderHook(() => useConnectionStatus());
    await waitFor(() => expect(result.current.lastBackendCheck).not.toBeNull());
    expect(result.current).toMatchObject({ state: 'online', isOnline: true, isBackendAvailable: true });
    expect(fetch).toHaveBeenCalledWith('https://drift.test/api/health', expect.objectContaining({ cache: 'no-store' }));
  });

  it('reports a backend that does not answer as down', async () => {
    healthy = false;
    const { result } = renderHook(() => useConnectionStatus());
    await waitFor(() => expect(result.current.state).toBe('backend-down'));
    expect(result.current.isOnline).toBe(true);
  });

  it('follows the browser offline and online, and calls back once on reconnect', async () => {
    const onReconnect = vi.fn();
    const { result } = renderHook(() => useConnectionStatus({ onReconnect, enablePolling: false }));

    act(() => {
      window.dispatchEvent(new Event('offline'));
    });
    expect(result.current.state).toBe('offline');
    expect(onReconnect).not.toHaveBeenCalled();

    act(() => {
      window.dispatchEvent(new Event('online'));
    });
    await waitFor(() => expect(result.current.state).toBe('online'));
    await waitFor(() => expect(onReconnect).toHaveBeenCalledTimes(1));
  });

  it('checks the backend on demand', async () => {
    const { result } = renderHook(() => useConnectionStatus({ enablePolling: false }));
    healthy = false;
    let available = true;
    await act(async () => {
      available = await result.current.checkBackend();
    });
    expect(available).toBe(false);
    expect(result.current.state).toBe('backend-down');
  });
});
