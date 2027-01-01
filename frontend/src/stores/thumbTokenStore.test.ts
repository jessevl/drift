/**
 * @file thumbTokenStore.test.ts
 * @description The token store keeps a bounded number of tokens, dropping the oldest but never one in use; asks for what is on screen first and again after a failure; an old token is never handed to a media element, while thumbnails keep theirs until the new one arrives.
 * @vitest-environment jsdom
 */
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const fetchBlobTokens = vi.fn((hashes: string[]) => Promise.resolve(Object.fromEntries(hashes.map((h) => [h, `new-${h}`]))));
vi.mock('@/api/blobsApi', () => ({ fetchBlobTokens: (hashes: string[]) => fetchBlobTokens(hashes) }));

const { MAX_TOKENS, isFresh, mergeTokens, useBlobToken, useThumbTokenStore } = await import('./thumbTokenStore');

const HOUR = 60 * 60 * 1000;

afterEach(() => {
  useThumbTokenStore.setState({ tokens: {} });
  fetchBlobTokens.mockReset();
  fetchBlobTokens.mockImplementation((hashes) => Promise.resolve(Object.fromEntries(hashes.map((h) => [h, `new-${h}`]))));
});

describe('mergeTokens', () => {
  it('keeps everything under the cap', () => {
    const merged = mergeTokens({ a: { token: 'x', at: 1 } }, { b: { token: 'y', at: 2 } });
    expect(Object.keys(merged).sort()).toEqual(['a', 'b']);
  });

  it('drops the oldest past the cap and keeps the newest', () => {
    let tokens: Parameters<typeof mergeTokens>[0] = {};
    for (let i = 0; i < MAX_TOKENS + 50; i++) tokens = mergeTokens(tokens, { [`h${i}`]: { token: 't', at: i } });
    expect(Object.keys(tokens)).toHaveLength(MAX_TOKENS);
    expect(tokens['h0']).toBeUndefined();
    expect(tokens[`h${MAX_TOKENS + 49}`]).toBeDefined();
  });
});

describe('isFresh', () => {
  it('trusts a token for 50 minutes', () => {
    expect(isFresh({ token: 't', at: 0 }, 49 * 60 * 1000)).toBe(true);
    expect(isFresh({ token: 't', at: 0 }, 51 * 60 * 1000)).toBe(false);
    expect(isFresh(undefined)).toBe(false);
  });
});

describe('useBlobToken', () => {
  it('gives no token while the kept one is old, and the renewed one once it arrives', async () => {
    useThumbTokenStore.setState({ tokens: { abc: { token: 'old', at: Date.now() - 2 * HOUR } } });
    const { result } = renderHook(() => useBlobToken('abc'));
    expect(result.current).toBeUndefined();
    await waitFor(() => expect(result.current).toBe('new-abc'));
    expect(fetchBlobTokens).toHaveBeenCalledWith(['abc']);
  });

  it('keeps showing an old thumbnail token until the new one arrives', async () => {
    useThumbTokenStore.setState({ tokens: { abc: { token: 'old', at: Date.now() - 2 * HOUR } } });
    const { result } = renderHook(() => useBlobToken('abc', true));
    expect(result.current).toBe('old');
    await waitFor(() => expect(result.current).toBe('new-abc'));
  });

  it('does not ask again for a fresh token', () => {
    useThumbTokenStore.setState({ tokens: { abc: { token: 'kept', at: Date.now() } } });
    const { result } = renderHook(() => useBlobToken('abc'));
    expect(result.current).toBe('kept');
    expect(fetchBlobTokens).not.toHaveBeenCalled();
  });
});

describe('what is on screen', () => {
  const sha = (i: number) => `h${i}`;

  it('keeps the tokens of shown blobs past the cap, whatever their age', () => {
    let tokens: Parameters<typeof mergeTokens>[0] = {};
    for (let i = 0; i < MAX_TOKENS + 50; i++) tokens = mergeTokens(tokens, { [sha(i)]: { token: 't', at: i } }, (key) => key === 'h0');
    expect(Object.keys(tokens)).toHaveLength(MAX_TOKENS);
    expect(tokens['h0']).toBeDefined();
    expect(tokens['h1']).toBeUndefined();
  });

  it('settles with more blobs shown than it keeps tokens: each is asked for once', async () => {
    const count = MAX_TOKENS + 400;
    const { result, unmount } = renderHook(() => Array.from({ length: count }, (_, i) => useBlobToken(sha(i), true)));
    await waitFor(() => expect(result.current.every((token) => token !== undefined)).toBe(true), { timeout: 10_000 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(fetchBlobTokens.mock.calls.flatMap(([hashes]) => hashes)).toHaveLength(count);
    expect(result.current.every((token) => token !== undefined)).toBe(true);
    unmount();
  }, 20_000);

  it('asks for what came into view last first, and not for what has left', async () => {
    const answers: (() => void)[] = [];
    fetchBlobTokens.mockImplementation((hashes) => new Promise((resolve) => answers.push(() => resolve(Object.fromEntries(hashes.map((h) => [h, `new-${h}`]))))));
    const show = (from: number, count: number) => renderHook(() => Array.from({ length: count }, (_, i) => useBlobToken(sha(from + i), true)));
    const first = show(0, 400); // two full requests: all that may be under way
    await waitFor(() => expect(fetchBlobTokens).toHaveBeenCalledTimes(2));
    const passed = show(1000, 300);
    const now = show(2000, 20);
    passed.unmount(); // scrolled past before its turn came
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(fetchBlobTokens).toHaveBeenCalledTimes(2);
    answers[0]?.();
    await waitFor(() => expect(fetchBlobTokens).toHaveBeenCalledTimes(3));
    expect(new Set(fetchBlobTokens.mock.calls[2]?.[0])).toEqual(new Set(Array.from({ length: 20 }, (_, i) => sha(2000 + i))));
    expect(fetchBlobTokens.mock.calls[2]?.[0]).toHaveLength(20);
    answers.forEach((answer) => answer());
    await waitFor(() => expect(now.result.current.every((token) => token !== undefined)).toBe(true));
    first.unmount();
    now.unmount();
  });

  it('asks again after a failed request, and lets a new tile through meanwhile', async () => {
    fetchBlobTokens.mockImplementationOnce(() => Promise.reject(new Error('offline')));
    const first = renderHook(() => useBlobToken('abc', true));
    await waitFor(() => expect(fetchBlobTokens).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(fetchBlobTokens).toHaveBeenCalledTimes(1);
    const second = renderHook(() => useBlobToken('def', true));
    await waitFor(() => expect(second.result.current).toBe('new-def'), { timeout: 1000 });
    await waitFor(() => expect(first.result.current).toBe('new-abc'), { timeout: 1000 });
    first.unmount();
    second.unmount();
  });

  it('asks again on its own when nothing else does', async () => {
    fetchBlobTokens.mockImplementationOnce(() => Promise.reject(new Error('offline')));
    const { result, unmount } = renderHook(() => useBlobToken('abc', true));
    await waitFor(() => expect(result.current).toBe('new-abc'), { timeout: 4000 });
    unmount();
  }, 8000);
});
