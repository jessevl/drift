/**
 * @file uploadQueue.test.ts
 * @description Tests the asset queue: hashing, enqueueing without waiting for the network, uploading in order with the workspace field
 * first, retry with backoff, and `resolveAssetUrl` before (local blob URL) and after (server URL with a batched token) the upload.
 * Used by: Vitest.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const send = vi.fn();

vi.mock('@/api/client', () => ({
  pb: { baseURL: 'https://drift.test', send: (...args: unknown[]) => send(...args) },
}));

vi.mock('@/stores/workspaceStore', () => ({
  useWorkspaceStore: { getState: () => ({ currentWorkspaceId: 'w1' }) },
}));

const queue = await import('./uploadQueue');
const { offlineDb } = await import('./offlineDb');

const SHA_ABC = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
const file = (text: string, name = 'a.txt', type = 'text/plain') => new File([text], name, { type });

function setOnLine(value: boolean) {
  Object.defineProperty(navigator, 'onLine', { value, configurable: true });
}

beforeEach(async () => {
  send.mockReset();
  await offlineDb.uploadQueue.clear();
  setOnLine(false); // enqueueing must not start an upload by itself in most tests
  queue.clearAssetCaches();
  URL.createObjectURL = vi.fn(() => 'blob:local-1');
  URL.revokeObjectURL = vi.fn();
});

describe('hashing', () => {
  it('computes the SHA-256 the server uses to name blobs', async () => {
    expect(await queue.sha256Hex(new TextEncoder().encode('abc').buffer as ArrayBuffer)).toBe(SHA_ABC);
  });
});

describe('addAsset', () => {
  it('returns the asset reference at once and stores the bytes without any request', async () => {
    const reference = await queue.addAsset(file('abc'));
    expect(reference).toBe(`asset:${SHA_ABC}`);
    expect(send).not.toHaveBeenCalled();

    const row = await offlineDb.uploadQueue.get(`w1:${SHA_ABC}`);
    expect(row).toMatchObject({ workspace: 'w1', sha: SHA_ABC, mime: 'text/plain', name: 'a.txt', size: 3, attempts: 0 });
    expect(new TextDecoder().decode(row && row.kind !== 'file' ? row.bytes : undefined)).toBe('abc');
    expect(await queue.getPendingUploadCount('w1')).toBe(1);
  });

  it('queues the same bytes once', async () => {
    await queue.addAsset(file('abc', 'one.txt'));
    await queue.addAsset(file('abc', 'two.txt'));
    expect(await queue.getPendingUploadCount()).toBe(1);
  });

  it('keeps assets of different workspaces apart', async () => {
    await queue.addAsset(file('abc'), 'w1');
    await queue.addAsset(file('abc'), 'w2');
    expect(await queue.getPendingUploadCount('w1')).toBe(1);
    expect(await queue.getPendingUploadCount('w2')).toBe(1);
  });

  it('starts uploading right away when online', async () => {
    setOnLine(true);
    send.mockResolvedValue({ sha: SHA_ABC });
    await queue.addAsset(file('abc'));
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  });
});

describe('uploading', () => {
  it('posts the workspace field before the file, then removes the asset from the queue', async () => {
    send.mockResolvedValue({ sha: SHA_ABC });
    await queue.addAsset(file('abc', 'photo.png', 'image/png'));
    await queue.processUploadQueue('w1');

    expect(send).toHaveBeenCalledTimes(1);
    const [path, options] = send.mock.calls[0] as [string, { method: string; body: FormData }];
    expect(path).toBe('/api/blobs');
    expect(options.method).toBe('POST');
    expect([...options.body.keys()]).toEqual(['workspace', 'file']);
    expect(options.body.get('workspace')).toBe('w1');
    expect((options.body.get('file') as File).type).toBe('image/png');
    expect(await queue.getPendingUploadCount()).toBe(0);
  });

  it('uploads oldest first', async () => {
    send.mockResolvedValue({});
    await queue.addAsset(file('first'));
    await new Promise((resolve) => setTimeout(resolve, 3));
    await queue.addAsset(file('second'));
    await queue.processUploadQueue('w1');
    const names = send.mock.calls.map(([, options]) => ((options as { body: FormData }).body.get('file') as File).name);
    expect(names).toEqual(['a.txt', 'a.txt']);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('retries with backoff after a failure, and only when the retry is due', async () => {
    send.mockRejectedValueOnce({ status: 500, message: 'boom' });
    await queue.addAsset(file('abc'));
    await queue.processUploadQueue('w1');

    const failed = await offlineDb.uploadQueue.get(`w1:${SHA_ABC}`);
    expect(failed?.attempts).toBe(1);
    expect(failed?.lastError).toContain('boom');
    expect(failed?.retryAfter).toBeGreaterThan(Date.now());

    send.mockResolvedValue({});
    await queue.processUploadQueue('w1'); // not due yet
    expect(send).toHaveBeenCalledTimes(1);

    await offlineDb.uploadQueue.update(`w1:${SHA_ABC}`, { retryAfter: 0 });
    await queue.processUploadQueue('w1');
    expect(send).toHaveBeenCalledTimes(2);
    expect(await queue.getPendingUploadCount()).toBe(0);
  });

  it('stops at the first network failure instead of failing every asset', async () => {
    send.mockRejectedValue({ status: 0, message: 'Failed to fetch' });
    await queue.addAsset(file('one'));
    await queue.addAsset(file('two'));
    await queue.processUploadQueue('w1');
    expect(send).toHaveBeenCalledTimes(1);
    expect(await queue.getPendingUploadCount()).toBe(2);
  });
});

describe('resolveAssetUrl', () => {
  it('gives a local blob URL while the asset is queued and the server URL with a token afterwards', async () => {
    send.mockImplementation(async (path: string) => {
      if (path === '/api/blobs/tokens') return { tokens: { [SHA_ABC]: 'tok/en' }, expires: new Date(Date.now() + 3_600_000).toISOString() };
      return {};
    });
    await queue.addAsset(file('abc', 'a.png', 'image/png'));

    expect(await queue.resolveAssetUrl(SHA_ABC)).toBe('blob:local-1');
    expect(await queue.resolveAssetUrl(SHA_ABC)).toBe('blob:local-1');
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);

    await queue.processUploadQueue('w1');
    expect(URL.revokeObjectURL).not.toHaveBeenCalled(); // images already on screen keep working for a while
    expect(await queue.resolveAssetUrl(SHA_ABC)).toBe(`https://drift.test/api/blobs/${SHA_ABC}?t=tok%2Fen`);
  });

  it('asks the server for an image variant, and leaves the queued original alone', async () => {
    send.mockResolvedValue({ tokens: { [SHA_ABC]: 'tok' }, expires: new Date(Date.now() + 3_600_000).toISOString() });
    expect(await queue.resolveAssetUrl(SHA_ABC, 'l')).toBe(`https://drift.test/api/blobs/${SHA_ABC}?v=l&t=tok`);

    await queue.addAsset(file('abc', 'a.png', 'image/png'));
    expect(await queue.resolveAssetUrl(SHA_ABC, 'm')).toBe('blob:local-1');
  });

  it('fetches tokens for assets requested together in one call, and caches them', async () => {
    const one = 'a'.repeat(64);
    const two = 'b'.repeat(64);
    send.mockResolvedValue({ tokens: { [one]: 't1', [two]: 't2' }, expires: new Date(Date.now() + 3_600_000).toISOString() });

    const [urlOne, urlTwo] = await Promise.all([queue.resolveAssetUrl(one), queue.resolveAssetUrl(two)]);
    expect(urlOne).toContain('t=t1');
    expect(urlTwo).toContain('t=t2');
    expect(send).toHaveBeenCalledTimes(1);
    expect((send.mock.calls[0]?.[1] as { body: { hashes: string[] } }).body.hashes.sort()).toEqual([one, two]);

    await queue.resolveAssetUrl(one);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('asks again for a token that is about to expire', async () => {
    const sha = 'c'.repeat(64);
    send.mockResolvedValueOnce({ tokens: { [sha]: 'old' }, expires: new Date(Date.now() + 10_000).toISOString() });
    send.mockResolvedValueOnce({ tokens: { [sha]: 'new' }, expires: new Date(Date.now() + 3_600_000).toISOString() });
    expect(await queue.resolveAssetUrl(sha)).toContain('t=old');
    expect(await queue.resolveAssetUrl(sha)).toContain('t=new');
  });

  it('is null when the server gives no token, or cannot be reached', async () => {
    const sha = 'd'.repeat(64);
    send.mockResolvedValueOnce({ tokens: {}, expires: new Date(Date.now() + 3_600_000).toISOString() });
    expect(await queue.resolveAssetUrl(sha)).toBeNull();
    send.mockRejectedValueOnce({ status: 0 });
    expect(await queue.resolveAssetUrl(sha)).toBeNull();
  });
});
