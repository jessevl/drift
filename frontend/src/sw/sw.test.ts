/**
 * @file sw.test.ts
 * @description Tests the helpers of the service worker: the blob cache key (tokens and names do not matter, the size variant does), byte ranges served from a cached body, and the share stash round trip. The shell parts (the redirect mark, which files the asset bucket keeps) are Frameer's and tested there.
 */
import { File as NodeFile } from 'node:buffer';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { blobCacheKey, blobShaOf } from './blobKey';
import { respondToRange } from './rangeResponse';
import { stashSharedFiles, takeSharedFiles } from './shareStash';
import { SHARE_CACHE } from './cacheNames';

const SHA = 'a'.repeat(64);

describe('blobCacheKey', () => {
  it('ignores tokens, names and the download flag', () => {
    const plain = blobCacheKey(new URL(`https://drift.test/api/blobs/${SHA}`));
    expect(plain).toBe(`https://drift.test/api/blobs/${SHA}`);
    expect(blobCacheKey(new URL(`https://drift.test/api/blobs/${SHA}?t=abc&name=x.pdf&download=1`))).toBe(plain);
  });

  it('keeps the size variant apart from the original', () => {
    expect(blobCacheKey(new URL(`https://drift.test/api/blobs/${SHA}?v=m&t=abc`))).toBe(`https://drift.test/api/blobs/${SHA}?v=m`);
    expect(blobCacheKey(new URL(`https://drift.test/api/blobs/${SHA}?v=huge`))).toBe(`https://drift.test/api/blobs/${SHA}`);
  });

  it('keeps a video’s scrub strip apart from the video, so opening it never gets the strip', () => {
    const video = blobCacheKey(new URL(`https://drift.test/api/blobs/${SHA}?t=abc&name=clip.mp4`));
    expect(blobCacheKey(new URL(`https://drift.test/api/blobs/${SHA}?t=abc&name=clip.mp4&v=strip`))).toBe(`https://drift.test/api/blobs/${SHA}?v=strip`);
    expect(blobCacheKey(new URL(`https://drift.test/api/blobs/${SHA}?v=strip`))).not.toBe(video);
  });

  it('is null for anything else', () => {
    expect(blobCacheKey(new URL('https://drift.test/api/items/abc'))).toBeNull();
    expect(blobCacheKey(new URL('https://drift.test/api/blobs/tokens'))).toBeNull();
    expect(blobCacheKey(new URL(`https://drift.test/api/blobs/${SHA}/extra`))).toBeNull();
    expect(blobShaOf(new URL(`https://drift.test/api/blobs/${SHA}`))).toBe(SHA);
  });
});

describe('respondToRange', () => {
  const body = () => new Response('0123456789', { status: 200, headers: { 'Content-Type': 'text/plain' } });

  it('returns the whole response without a Range header', async () => {
    const response = await respondToRange(body(), null);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('0123456789');
  });

  it('serves a slice with Content-Range', async () => {
    const response = await respondToRange(body(), 'bytes=2-4');
    expect(response.status).toBe(206);
    expect(response.headers.get('Content-Range')).toBe('bytes 2-4/10');
    expect(await response.text()).toBe('234');
  });

  it('serves open-ended and suffix ranges', async () => {
    expect(await (await respondToRange(body(), 'bytes=7-')).text()).toBe('789');
    expect(await (await respondToRange(body(), 'bytes=-3')).text()).toBe('789');
    expect((await respondToRange(body(), 'bytes=5-99')).headers.get('Content-Range')).toBe('bytes 5-9/10');
  });

  it('answers 416 outside the body and ignores ranges it cannot read', async () => {
    const outside = await respondToRange(body(), 'bytes=20-30');
    expect(outside.status).toBe(416);
    expect(outside.headers.get('Content-Range')).toBe('bytes */10');
    expect((await respondToRange(body(), 'items=1-2')).status).toBe(200);
    expect((await respondToRange(body(), 'bytes=0-1,4-5')).status).toBe(200);
  });
});

/** The parts of CacheStorage the stash uses. */
function fakeStorage(): CacheStorage {
  const caches = new Map<string, Map<string, Response>>();
  const open = async (name: string) => {
    const entries = caches.get(name) ?? new Map<string, Response>();
    caches.set(name, entries);
    return {
      put: async (key: string, response: Response) => void entries.set(new URL(key, 'https://drift.test').pathname, response),
      keys: async () => [...entries.keys()].map((key) => new Request(new URL(key, 'https://drift.test'))),
      match: async (request: Request) => entries.get(new URL(request.url).pathname)?.clone(),
    } as unknown as Cache;
  };
  return { open, has: async (name: string) => caches.has(name), delete: async (name: string) => caches.delete(name) } as unknown as CacheStorage;
}

describe('the share stash', () => {
  // jsdom's File is not one Node's Response can read; the worker runs where both are the platform's.
  beforeAll(() => {
    vi.stubGlobal('File', NodeFile);
  });

  it('hands the shared files back once, with their names and types', async () => {
    const storage = fakeStorage();
    const kept = await stashSharedFiles(storage, [new File(['hello'], 'résumé 1.txt', { type: 'text/plain', lastModified: 1_700_000_000_000 }), new File([new Uint8Array([1, 2, 3])], 'photo.png', { type: 'image/png' })]);
    expect(kept).toBe(2);

    const files = await takeSharedFiles(storage);
    expect(files.map((f) => f.name).sort()).toEqual(['photo.png', 'résumé 1.txt']);
    const text = files.find((f) => f.name === 'résumé 1.txt');
    expect(text?.type).toBe('text/plain');
    expect(text?.lastModified).toBe(1_700_000_000_000);
    expect(await text?.text()).toBe('hello');

    expect(await takeSharedFiles(storage)).toEqual([]);
    expect(await storage.has(SHARE_CACHE)).toBe(false);
  });
});
