/**
 * @file commentCountsStore.test.ts
 * @description The open-comment counts: loaded per base, read by row id across the open bases, and refreshed when the base's threads change.
 */
import { describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ fetchCommentCounts: vi.fn(), subscribeToComments: vi.fn() }));
vi.mock('@/api/baseConnectedApi', () => api);

const { selectCommentCount, useCommentCountsStore } = await import('./commentCountsStore');

describe('commentCountsStore', () => {
  it('reads counts by row across bases and refreshes on a thread change', async () => {
    api.fetchCommentCounts.mockImplementation((base: string) => Promise.resolve(base === 'b1' ? { r1: 2 } : { r9: 1 }));
    let changed = () => undefined as void;
    api.subscribeToComments.mockImplementation((_base: string, callback: () => void) => {
      changed = callback;
      return () => undefined;
    });
    useCommentCountsStore.getState().follow('b1');
    await useCommentCountsStore.getState().refresh('b2');
    await vi.waitFor(() => expect(selectCommentCount('r1')(useCommentCountsStore.getState())).toBe(2));
    expect(selectCommentCount('r9')(useCommentCountsStore.getState())).toBe(1);
    expect(selectCommentCount('zz')(useCommentCountsStore.getState())).toBe(0);
    api.fetchCommentCounts.mockResolvedValue({});
    changed();
    await vi.waitFor(() => expect(selectCommentCount('r1')(useCommentCountsStore.getState())).toBe(0));
  });
});
