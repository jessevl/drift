/**
 * @file stripBackfill.test.ts
 * @description Tests the idle backfill: one video at a time, a video queued once, tiles that leave withdraw their request, and a video that already has a strip is never queued.
 * Used by: Vitest.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';

const captured: string[] = [];
let release: (() => void) | null = null;
vi.mock('@/api/client', () => ({ pb: { authStore: { isValid: true } } }));
vi.mock('@/api/itemsApi', () => ({ putThumbnail: vi.fn(async () => undefined), putVideoStrip: vi.fn(async () => undefined) }));
vi.mock('@/items/preview/useFileSource', () => ({
  loadFileContent: async (item: { id: string }) => ({ sha: item.id, name: 'a.mp4', thumbs: { s: 'x' } }),
  buildSource: () => ({ url: '/u' }),
}));
vi.mock('@/items/preview/viewers/useClientPoster', () => ({ captureFrame: vi.fn(async () => null) }));
vi.mock('@/stores/thumbTokenStore', () => ({ isFresh: (entry: unknown) => entry !== undefined, useThumbTokenStore: { getState: () => ({ request: () => undefined, tokens: { v1: { token: 't' }, v2: { token: 't' }, v3: { token: 't' } } }) } }));
vi.mock('./captureStrip', () => ({
  captureStrip: (url: string) => {
    captured.push(url);
    return new Promise((resolve) => {
      release = () => resolve(null);
    });
  },
}));
import { queueVideoStrip, resetStripBackfill } from './stripBackfill';

const flush = async () => {
  await vi.advanceTimersByTimeAsync(600);
};

describe('queueVideoStrip', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    captured.length = 0;
    release = null;
    resetStripBackfill();
  });
  afterEach(() => vi.useRealTimers());

  it('works on one video at a time and on a queued video only once', async () => {
    const a = makeItem({ id: 'v1', mime: 'video/mp4', thumbs: { s: 'x' } });
    const b = makeItem({ id: 'v2', mime: 'video/mp4', thumbs: { s: 'x' } });
    queueVideoStrip(a);
    queueVideoStrip(a);
    queueVideoStrip(b);
    await flush();
    expect(captured).toHaveLength(1);
    release?.();
    await flush();
    expect(captured).toHaveLength(2);
    release?.();
    await flush();
    queueVideoStrip(a); // done this session: not again
    await flush();
    expect(captured).toHaveLength(2);
  });

  it('drops a request withdrawn before its turn and ignores photos and videos that have a strip', async () => {
    const withdraw = queueVideoStrip(makeItem({ id: 'v3', mime: 'video/mp4', thumbs: { s: 'x' } }));
    withdraw();
    queueVideoStrip(makeItem({ id: 'p', mime: 'image/jpeg' }));
    queueVideoStrip(makeItem({ id: 'v1', mime: 'video/mp4', meta: { strip: { frames: 16, duration: 9 } } }));
    await flush();
    expect(captured).toHaveLength(0);
  });
});
