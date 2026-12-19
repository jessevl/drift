// @vitest-environment jsdom
/**
 * @file compassStore.test.ts
 * @description The features list: a Compass that was not ready at start is picked up within 15 seconds, a failed ask keeps what was known and is repeated, and the 10-minute refresh stays.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { features, pref } = vi.hoisted(() => ({ features: vi.fn(), pref: vi.fn() }));
vi.mock('@/api/compassApi', () => ({ fetchAiFeatures: features }));
vi.mock('@/api/userPrefsApi', () => ({ fetchUserPref: pref, saveUserPref: vi.fn() }));

import { RETRY_MS, startCompassFeatures, useCompassStore } from './compassStore';

beforeEach(() => {
  vi.useFakeTimers();
  features.mockReset();
  pref.mockReset().mockResolvedValue(null);
  useCompassStore.setState({ features: [], hideAi: false, loaded: false, retry: false });
});
afterEach(() => vi.useRealTimers());

describe('startCompassFeatures', () => {
  it('asks again every 15 s while Compass is not ready, then settles', async () => {
    features.mockResolvedValueOnce({ features: [], pending: true }).mockResolvedValue({ features: ['meaning', 'rewrite'], pending: false });
    const stop = startCompassFeatures();
    await vi.advanceTimersByTimeAsync(0);
    expect(useCompassStore.getState().features).toEqual([]);
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    expect(useCompassStore.getState().features).toEqual(['meaning', 'rewrite']);
    expect(useCompassStore.getState().retry).toBe(false);
    const asked = features.mock.calls.length;
    await vi.advanceTimersByTimeAsync(RETRY_MS * 4);
    expect(features.mock.calls.length).toBe(asked);
    stop();
  });
  it('keeps the known features when an ask fails, and asks again soon', async () => {
    features.mockResolvedValueOnce({ features: ['rewrite'], pending: false }).mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ features: ['rewrite'], pending: false });
    const stop = startCompassFeatures();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    expect(useCompassStore.getState().features).toEqual(['rewrite']);
    expect(useCompassStore.getState().retry).toBe(true);
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    expect(useCompassStore.getState().retry).toBe(false);
    stop();
  });
});
