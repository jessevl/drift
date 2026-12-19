/**
 * @file smartPrefsStore.test.ts
 * @description The smart preferences: the server's copy wins on load, a change is saved to `users.preferences.smart` after a pause, this device's choices become the person's when the server has none, and an offline load keeps the device copy.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fetchSmartPrefs = vi.fn();
const saveSmartPrefs = vi.fn<(prefs: unknown) => Promise<void>>(async () => undefined);
vi.mock('@/api/userPrefsApi', () => ({ fetchSmartPrefs: () => fetchSmartPrefs(), saveSmartPrefs: (prefs: unknown) => saveSmartPrefs(prefs) }));

const { useSmartPrefsStore } = await import('./smartPrefsStore');

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  useSmartPrefsStore.setState({ overrides: {}, hiddenBuiltins: {} });
});
afterEach(() => vi.useRealTimers());

describe('smartPrefsStore', () => {
  it('takes the server copy over the device copy', async () => {
    useSmartPrefsStore.setState({ overrides: { a: { rail: false } } });
    fetchSmartPrefs.mockResolvedValue({ overrides: { b: { today: true } }, hiddenBuiltins: { 'builtin:x': true } });
    await useSmartPrefsStore.getState().load();
    expect(useSmartPrefsStore.getState().overrides).toEqual({ b: { today: true } });
    expect(useSmartPrefsStore.getState().hiddenBuiltins).toEqual({ 'builtin:x': true });
  });

  it('saves a change to the server once, after a pause', async () => {
    useSmartPrefsStore.getState().hideBuiltin('builtin:a');
    useSmartPrefsStore.getState().setOverride('s1', { rail: false });
    expect(saveSmartPrefs).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(900);
    expect(saveSmartPrefs).toHaveBeenCalledTimes(1);
    expect(saveSmartPrefs).toHaveBeenCalledWith({ overrides: { s1: { rail: false } }, hiddenBuiltins: { 'builtin:a': true } });
  });

  it('keeps the device choices and sends them when the server has none', async () => {
    useSmartPrefsStore.setState({ hiddenBuiltins: { 'builtin:a': true } });
    fetchSmartPrefs.mockResolvedValue(null);
    await useSmartPrefsStore.getState().load();
    await vi.advanceTimersByTimeAsync(900);
    expect(useSmartPrefsStore.getState().hiddenBuiltins).toEqual({ 'builtin:a': true });
    expect(saveSmartPrefs).toHaveBeenCalledTimes(1);
  });

  it('keeps the device copy when the server cannot be reached', async () => {
    useSmartPrefsStore.setState({ overrides: { a: { rail: true } } });
    fetchSmartPrefs.mockRejectedValue(new Error('offline'));
    await useSmartPrefsStore.getState().load();
    expect(useSmartPrefsStore.getState().overrides).toEqual({ a: { rail: true } });
  });
});
