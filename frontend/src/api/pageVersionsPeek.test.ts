/**
 * @file pageVersionsPeek.test.ts
 * @description Tests that a prefetched first page of a page's history is kept briefly for the Versions panel's first paint, fetched once, and dropped when stale.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const send = vi.fn();
vi.mock('./client', () => ({ pb: { send: (...args: unknown[]) => send(...args), authStore: { token: '' } } }));

import { peekPageVersions, prefetchPageVersions } from './pageVersionsPeek';

const page = { versions: [{ id: 'current' }], next: '' };

beforeEach(() => {
  vi.useFakeTimers();
  send.mockReset();
  send.mockResolvedValue(page);
});
afterEach(() => vi.useRealTimers());

describe('prefetchPageVersions', () => {
  it('has nothing to show before the list arrives, then the list, fetched once', async () => {
    expect(peekPageVersions('p1')).toBeNull();
    prefetchPageVersions('p1');
    prefetchPageVersions('p1');
    await vi.advanceTimersByTimeAsync(0);
    expect(peekPageVersions('p1')).toEqual(page);
    prefetchPageVersions('p1');
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('lets a stale list go', async () => {
    prefetchPageVersions('p2');
    await vi.advanceTimersByTimeAsync(0);
    expect(peekPageVersions('p2')).not.toBeNull();
    await vi.advanceTimersByTimeAsync(16_000);
    expect(peekPageVersions('p2')).toBeNull();
  });
});
