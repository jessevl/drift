/**
 * @file uploadBatch.test.ts
 * @description Tests the batch request: the fields in front of each file, progress, a connection that stands still, answers that do not come from Drift, stopping, and the check whether the server answers.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./client', () => ({ pb: { baseURL: 'https://drift.test', authStore: { token: 'token' }, send: vi.fn() } }));

import { serverAnswers, uploadBatch, UploadError } from './uploadBatch';

class FakeRequest {
  static last: FakeRequest;
  upload: { onprogress?: (event: { loaded: number; total: number }) => void; onload?: () => void } = {};
  onload?: () => void;
  onerror?: () => void;
  status = 0;
  responseText = '';
  aborted = false;
  headers: Record<string, string> = {};
  url = '';
  body: FormData | undefined;
  constructor() {
    FakeRequest.last = this;
  }
  open(_method: string, url: string) {
    this.url = url;
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  send(body: FormData) {
    this.body = body;
  }
  abort() {
    this.aborted = true;
  }
  answer(status: number, text: string) {
    this.status = status;
    this.responseText = text;
    this.onload?.();
  }
}

const files = [new File(['aaaa'], 'a.jpg'), new File(['bb'], 'b.jpg')];
const failure = (promise: Promise<unknown>) => promise.then(() => null, (error: unknown) => error as UploadError);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('XMLHttpRequest', FakeRequest);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('uploadBatch', () => {
  it('puts the id and the modified time in front of the file they belong to, and reports progress', async () => {
    const onProgress = vi.fn();
    const sent = uploadBatch('w1', 'f1', 'ask', files, { ids: ['id-a', 'id-b'], onProgress });
    const request = FakeRequest.last;
    expect(request.url).toBe('https://drift.test/api/uploads/batch');
    expect(request.headers.Authorization).toBe('token');
    expect([...(request.body?.keys() ?? [])]).toEqual(['workspace', 'parent', 'conflict', 'modified', 'id', 'files', 'modified', 'id', 'files']);
    expect(request.body?.getAll('id')).toEqual(['id-a', 'id-b']);

    request.upload.onprogress?.({ loaded: 3, total: 500 });
    request.upload.onprogress?.({ loaded: 400, total: 500 });
    expect(onProgress.mock.calls).toEqual([[3], [6]]); // never more than the files themselves

    request.answer(200, JSON.stringify({ results: [{ name: 'a.jpg', status: 'created' }, { name: 'b.jpg', status: 'skipped' }] }));
    expect((await sent).map((r) => r.status)).toEqual(['created', 'skipped']);
  });

  it('gives a connection up that stands still, but not a server that is storing the files', async () => {
    const stuck = failure(uploadBatch('w1', '', 'ask', files));
    FakeRequest.last.upload.onprogress?.({ loaded: 3, total: 500 });
    vi.advanceTimersByTime(61_000);
    expect(FakeRequest.last.aborted).toBe(true);
    expect((await stuck)?.status).toBeUndefined();

    const slow = uploadBatch('w1', '', 'ask', files);
    FakeRequest.last.upload.onprogress?.({ loaded: 500, total: 500 });
    vi.advanceTimersByTime(120_000);
    expect(FakeRequest.last.aborted).toBe(false);
    FakeRequest.last.answer(200, '{"results":[]}');
    await expect(slow).resolves.toEqual([]);
  });

  it('passes on the message of Drift, and leaves out what a proxy or a sign-in page of the network says', async () => {
    const answer = (status: number, text: string) => {
      const result = failure(uploadBatch('w1', '', 'ask', files));
      FakeRequest.last.answer(status, text);
      return result;
    };
    expect(await answer(403, '{"message":"Not a member"}')).toMatchObject({ status: 403, message: 'Not a member' });
    expect(await answer(413, '<html>nginx</html>')).toMatchObject({ status: 413, message: '' });
    const portal = await answer(200, '<html>Welcome to the hotel</html>');
    expect(portal).toBeInstanceOf(UploadError);
    expect(portal?.status).toBeUndefined(); // counts as no answer
  });

  it('stops when it is told to', async () => {
    const controller = new AbortController();
    const stopped = failure(uploadBatch('w1', '', 'ask', files, { signal: controller.signal }));
    controller.abort();
    expect(await stopped).toBeInstanceOf(UploadError);
    expect(FakeRequest.last.aborted).toBe(true);
  });
});

describe('serverAnswers', () => {
  it('is true only for Drift itself', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    fetch.mockResolvedValueOnce(new Response('{"status":"ok","version":"1.2.3"}'));
    expect(await serverAnswers()).toBe(true);
    fetch.mockResolvedValueOnce(new Response('<html>Sign in to the network</html>'));
    expect(await serverAnswers()).toBe(false);
    fetch.mockResolvedValueOnce(new Response('', { status: 502 }));
    expect(await serverAnswers()).toBe(false);
    fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await serverAnswers()).toBe(false);
  });
});
