/**
 * @file thumbTokenStore.test.ts
 * @description The token store keeps a bounded number of tokens, dropping the oldest; an old token is never handed to a media element, while thumbnails keep theirs until the new one arrives.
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
  fetchBlobTokens.mockClear();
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
