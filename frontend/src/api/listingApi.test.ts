/**
 * @file listingApi.test.ts
 * @description Tests the conditional listing request: the query a view produces, the validator sent and read back, a 304, and the counts call.
 * Used by: Vitest.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const send = vi.fn();
vi.mock('./client', () => ({ pb: { send: (...args: unknown[]) => send(...args) } }));

const { fetchFolderCounts, fetchListing, filterParams } = await import('./listingApi');

type SendOptions = { query: Record<string, string | number>; headers: Record<string, string>; fetch: (url: string, config?: RequestInit) => Promise<Response> };

/** Makes `pb.send` call the `fetch` it was given, with a canned response, as the SDK does. */
function respond(status: number, headers: Record<string, string>, body: unknown) {
  send.mockImplementationOnce(async (_path: string, options: SendOptions) => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => new Response(status === 304 ? null : JSON.stringify(body), { status, headers })) as typeof fetch;
    try {
      await options.fetch('http://x/', {});
    } finally {
      globalThis.fetch = originalFetch;
    }
    return status === 304 ? {} : body;
  });
}

const request = { folder: 'f1', workspace: 'w', sort: 'name', dir: 'asc', limit: 200, shape: 'compact' } as const;

beforeEach(() => send.mockReset());

describe('fetchListing', () => {
  it('asks for the shape of the view mode and the filters, without an HTTP cache', async () => {
    respond(200, { ETag: '"abc"' }, { items: [], nextCursor: null });
    await fetchListing({ ...request, filters: { types: ['page'], kinds: ['image'], modified: 'week', by: ['u1'], tags: ['red'], ext: ['.pdf'] }, cursor: 'c' });
    const [path, options] = send.mock.calls[0] as [string, SendOptions];
    expect(path).toBe('/api/folders/f1/children');
    expect(options.query).toEqual({ sort: 'name', dir: 'asc', limit: 200, view: 'table', types: 'page', kinds: 'image', modified: 'week', by: 'u1', tags: 'red', ext: '.pdf', cursor: 'c' });
    expect(options).toMatchObject({ cache: 'no-store', headers: {} });
  });

  it('names the workspace for the root and reads the validator of a page', async () => {
    respond(200, { ETag: '"abc"' }, { items: [{ id: 'a', name: 'A.png' }], nextCursor: 'next' });
    const response = await fetchListing({ ...request, folder: 'root', shape: 'tiles' });
    expect((send.mock.calls[0] as [string, SendOptions])[1].query).toMatchObject({ workspace: 'w', view: 'grid' });
    expect(response).toMatchObject({ notModified: false, etag: '"abc"', nextCursor: 'next' });
    expect(response.notModified ? [] : response.items.map((i) => i.id)).toEqual(['a']);
  });

  it('sends the validator and reports a 304 as not modified', async () => {
    respond(304, { ETag: '"abc"' }, null);
    const response = await fetchListing(request, '"abc"');
    expect((send.mock.calls[0] as [string, SendOptions])[1].headers).toEqual({ 'If-None-Match': '"abc"' });
    expect(response).toEqual({ notModified: true, etag: '"abc"' });
  });
});

describe('fetchFolderCounts', () => {
  it('leaves the type out, since a pill never counts itself', async () => {
    send.mockResolvedValue({ all: 3, page: 3 });
    await fetchFolderCounts('f1', 'w', { types: ['page'], kinds: ['image'] });
    expect(send).toHaveBeenCalledWith('/api/folders/f1/counts', { query: { kinds: 'image' } });
    await fetchFolderCounts('root', 'w', undefined);
    expect(send).toHaveBeenLastCalledWith('/api/folders/root/counts', { query: { workspace: 'w' } });
  });
});

describe('filterParams', () => {
  it('drops empty filters and "any"', () => {
    expect(filterParams({ types: [], modified: 'any', tags: ['a', 'b'] })).toEqual({ tags: 'a,b' });
    expect(filterParams(undefined)).toEqual({});
  });
});
