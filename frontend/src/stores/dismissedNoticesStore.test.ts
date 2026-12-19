/**
 * @file dismissedNoticesStore.test.ts
 * @description The dismissed notices: the server's copy is read once, a dismissal is saved to `users.preferences.dismissed` after a pause (without losing ones made before the read), and an unreachable server still marks the store loaded.
 * Used by: Vitest.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fetchUserPref = vi.fn<(key: string) => Promise<unknown>>();
const saveUserPref = vi.fn<(key: string, value: unknown) => Promise<void>>(async () => undefined);
vi.mock('@/api/userPrefsApi', () => ({ fetchUserPref: (key: string) => fetchUserPref(key), saveUserPref: (key: string, value: unknown) => saveUserPref(key, value) }));

const { useDismissedNoticesStore } = await import('./dismissedNoticesStore');

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  useDismissedNoticesStore.setState({ tableBanners: {}, loaded: false });
});
afterEach(() => vi.useRealTimers());

describe('dismissedNoticesStore', () => {
  it('reads the server copy and marks the store loaded', async () => {
    fetchUserPref.mockResolvedValue({ tableBanners: { t1: true } });
    await useDismissedNoticesStore.getState().load();
    expect(useDismissedNoticesStore.getState()).toMatchObject({ tableBanners: { t1: true }, loaded: true });
    expect(fetchUserPref).toHaveBeenCalledWith('dismissed');
  });

  it('saves a dismissal once, after a pause, with the earlier ones', async () => {
    fetchUserPref.mockResolvedValue({ tableBanners: { old: true } });
    await useDismissedNoticesStore.getState().load();
    useDismissedNoticesStore.getState().dismissTableBanner('a');
    useDismissedNoticesStore.getState().dismissTableBanner('b');
    expect(saveUserPref).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(600);
    expect(saveUserPref).toHaveBeenCalledTimes(1);
    expect(saveUserPref).toHaveBeenCalledWith('dismissed', { tableBanners: { old: true, a: true, b: true } });
  });

  it('keeps a dismissal made before the read finished', async () => {
    useDismissedNoticesStore.getState().dismissTableBanner('early');
    fetchUserPref.mockResolvedValue({ tableBanners: { t1: true } });
    await useDismissedNoticesStore.getState().load();
    expect(useDismissedNoticesStore.getState().tableBanners).toEqual({ early: true, t1: true });
  });

  it('is loaded and empty when the server cannot be reached, and ignores a malformed copy', async () => {
    fetchUserPref.mockRejectedValue(new Error('offline'));
    await useDismissedNoticesStore.getState().load();
    expect(useDismissedNoticesStore.getState()).toMatchObject({ tableBanners: {}, loaded: true });
    fetchUserPref.mockResolvedValue('nonsense');
    await useDismissedNoticesStore.getState().load();
    expect(useDismissedNoticesStore.getState().tableBanners).toEqual({});
  });
});
