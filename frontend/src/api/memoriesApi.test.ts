/**
 * @file memoriesApi.test.ts
 * @description Tests that the Memories cards request tells the server the browser's time zone (`X-Drift-TZ`).
 * Used by: Vitest.
 */
import { describe, expect, it, vi } from 'vitest';

const send = vi.hoisted(() => vi.fn());
vi.mock('./client', () => ({ pb: { send } }));
vi.mock('@/lib/timeZone', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/timeZone')>()), browserTimeZone: () => 'Asia/Tokyo' }));

const { fetchMemories } = await import('./memoriesApi');

describe('fetchMemories', () => {
  it('sends the browser zone as X-Drift-TZ', async () => {
    send.mockResolvedValue({ memories: [] });
    await fetchMemories('w');
    expect(send).toHaveBeenCalledWith('/api/memories', expect.objectContaining({ headers: { 'X-Drift-TZ': 'Asia/Tokyo' }, query: { workspace: 'w' } }));
  });
});
