/**
 * @file useBuiltinLock.test.ts
 * @description Tests the built-in editor's hold on a file: the lock taken on open, the heartbeat, the release on close and on leaving the page, the read-only notices (someone else, another window, a desktop app, no connection) and a lock lost while away.
 * @vitest-environment jsdom
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ takeOfficeLock: vi.fn(), refreshOfficeLock: vi.fn(), releaseOfficeLock: vi.fn() }));
vi.mock('@/api/builtinOfficeApi', () => api);

import { HEARTBEAT_MS, heldNotice, useBuiltinLock } from './useBuiltinLock';

beforeEach(() => {
  api.takeOfficeLock.mockReset().mockResolvedValue({ mode: 'edit', lock: 'builtin:abc', version: 'v1' });
  api.refreshOfficeLock.mockReset().mockResolvedValue({ editors: [] });
  api.releaseOfficeLock.mockReset().mockResolvedValue(undefined);
});
afterEach(() => vi.useRealTimers());

describe('useBuiltinLock', () => {
  it('takes the lock, beats every 30 seconds, and releases it on close', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { result, unmount } = renderHook(() => useBuiltinLock('f1'));
    await waitFor(() => expect(result.current.lock).toEqual({ status: 'edit', lock: 'builtin:abc' }));
    expect(api.takeOfficeLock).toHaveBeenCalledWith('f1');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HEARTBEAT_MS * 2);
    });
    expect(api.refreshOfficeLock).toHaveBeenCalledTimes(2);
    expect(api.refreshOfficeLock).toHaveBeenCalledWith('f1', 'builtin:abc');
    unmount();
    expect(api.releaseOfficeLock).toHaveBeenCalledWith('f1', 'builtin:abc');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HEARTBEAT_MS * 2);
    });
    expect(api.refreshOfficeLock).toHaveBeenCalledTimes(2);
  });

  it('releases when the page goes away', async () => {
    const { result } = renderHook(() => useBuiltinLock('f1'));
    await waitFor(() => expect(result.current.lock.status).toBe('edit'));
    window.dispatchEvent(new Event('pagehide'));
    expect(api.releaseOfficeLock).toHaveBeenCalledWith('f1', 'builtin:abc');
  });

  it('opens read-only with who holds the file, or without a connection', async () => {
    api.takeOfficeLock.mockResolvedValue({ mode: 'view', holder: 'Ada', self: false });
    const { result, unmount } = renderHook(() => useBuiltinLock('f1'));
    await waitFor(() => expect(result.current.lock).toEqual({ status: 'view', notice: 'Open read-only: Ada is editing' }));
    unmount();
    expect(api.releaseOfficeLock).not.toHaveBeenCalled();

    api.takeOfficeLock.mockRejectedValue(new TypeError('Failed to fetch'));
    const offline = renderHook(() => useBuiltinLock('f1'));
    await waitFor(() => expect(offline.result.current.lock).toEqual({ status: 'view', notice: 'Open read-only: no connection to save changes' }));
  });

  it('says so when the heartbeat finds someone else holds the file now', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.refreshOfficeLock.mockResolvedValue({ mode: 'view', holder: 'Bo' });
    const { result } = renderHook(() => useBuiltinLock('f1'));
    await waitFor(() => expect(result.current.lock.status).toBe('edit'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
    });
    expect(result.current.lost).toEqual({ mode: 'view', holder: 'Bo' });
  });

  it('releases a lock that arrives after the editor closed', async () => {
    let answer: (value: unknown) => void = () => undefined;
    api.takeOfficeLock.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const { unmount } = renderHook(() => useBuiltinLock('f1'));
    unmount();
    await act(async () => answer({ mode: 'edit', lock: 'builtin:late', version: 'v1' }));
    expect(api.releaseOfficeLock).toHaveBeenCalledWith('f1', 'builtin:late');
  });
});

describe('heldNotice', () => {
  it('names the holder, the other window, or the desktop app', () => {
    expect(heldNotice({ mode: 'view', holder: 'Ada' })).toBe('Open read-only: Ada is editing');
    expect(heldNotice({ mode: 'view', holder: 'Me', self: true })).toBe('Open read-only: you are editing it in another window');
    expect(heldNotice({ mode: 'view', notice: 'This file is locked by a desktop app over WebDAV, so it opens read-only.' })).toBe('This file is locked by a desktop app over WebDAV, so it opens read-only.');
  });
});
