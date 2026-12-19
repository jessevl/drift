/**
 * @file compassApi.test.ts
 * @description The rewrite stream: deltas build the text as it is written, `done` gives the blocks, an error or a stream without `done` is "no rewrite this time".
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./client', () => ({ pb: { buildURL: (path: string) => path, authStore: { token: 't' } } }));

const { aiRewrite, parseEvent } = await import('./compassApi');

/** A fetch answer whose body arrives in the given chunks. */
function streamed(chunks: string[], ok = true): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
      controller.close();
    },
  });
  return { ok, body } as unknown as Response;
}

afterEach(() => vi.unstubAllGlobals());

describe('aiRewrite', () => {
  it('passes the mode and blocks, streams the text and returns the blocks', async () => {
    const fetchMock = vi.fn().mockResolvedValue(streamed(['event: delta\ndata: {"text":"Short"}\n\nevent: del', 'ta\ndata: {"text":" title"}\n\n', 'event: done\ndata: {"blocks":["Short title","Text."],"model":"Qwen3.5-4B"}\n\n']));
    vi.stubGlobal('fetch', fetchMock);
    const seen: string[] = [];
    const out = await aiRewrite('w', 'shorter', ['A long title', 'A text.'], (soFar) => seen.push(soFar));
    expect(out).toEqual({ blocks: ['Short title', 'Text.'], model: 'Qwen3.5-4B' });
    expect(seen).toEqual(['Short', 'Short title']);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('/api/compass/rewrite?workspace=w');
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({ mode: 'shorter', blocks: ['A long title', 'A text.'] });
  });

  it('fails on an error event, a broken done and a stream that ends early', async () => {
    for (const chunks of [['event: error\ndata: {"message":"No rewrite this time"}\n\n'], ['event: done\ndata: {"blocks":[1]}\n\n'], ['event: delta\ndata: {"text":"x"}\n\n']]) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamed(chunks)));
      await expect(aiRewrite('w', 'fix', ['x'], () => undefined)).rejects.toThrow('No rewrite this time');
    }
  });
});

describe('parseEvent', () => {
  it('reads the event name and its JSON, and skips what is not JSON', () => {
    expect(parseEvent('event: done\ndata: {"blocks":["a"]}')).toEqual({ name: 'done', data: { blocks: ['a'] } });
    expect(parseEvent('event: delta\ndata: not json')).toBeNull();
  });
});
