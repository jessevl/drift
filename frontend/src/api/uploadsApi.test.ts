/**
 * @file uploadsApi.test.ts
 * @description Tests that both upload endpoints get the file's modified time, which is what dates a photo without metadata on the timeline, and that a refusal with an outcome ends a resumable upload well.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { send, created } = vi.hoisted(() => ({ send: vi.fn(), created: [] as Array<{ metadata: Record<string, string>; onError: (error: unknown) => void }> }));
vi.mock('./client', () => ({ pb: { send, baseURL: '', authStore: { token: 't' } } }));
vi.mock('tus-js-client', () => ({
  Upload: class {
    constructor(_file: File, options: { metadata: Record<string, string>; onError: (error: unknown) => void }) {
      created.push(options);
    }
  },
}));

import { createTusUpload, modifiedOf, postBatch } from './uploadsApi';

/** The clock on this device's wall, labelled UTC. */
const wall = (year: number, month: number, day: number, hour: number, minute: number) => String(Date.UTC(year, month - 1, day, hour, minute));
const photo = (name: string, at: Date) => new File(['x'], name, { type: 'image/png', lastModified: at.getTime() });

beforeEach(() => {
  send.mockReset().mockResolvedValue({ results: [] });
  created.length = 0;
});

describe('the modified time of an upload', () => {
  it('is the wall clock of this device, so a picture from just after midnight keeps its day', () => {
    expect(modifiedOf(photo('a.png', new Date(2023, 6, 14, 0, 30)))).toBe(wall(2023, 7, 14, 0, 30));
    expect(modifiedOf(photo('b.png', new Date(2023, 0, 14, 0, 30)))).toBe(wall(2023, 1, 14, 0, 30));
  });

  it('goes in front of each file of a batch', async () => {
    await postBatch('w1', '', 'ask', [photo('a.png', new Date(2023, 6, 14, 9, 30)), photo('b.png', new Date(2021, 1, 3, 4, 5))]);
    const body = (send.mock.calls[0]?.[1] as { body: FormData }).body;
    const sent = [...body.entries()].slice(3).map(([key, value]) => [key, value instanceof File ? value.name : value]);
    expect(sent).toEqual([
      ['modified', wall(2023, 7, 14, 9, 30)],
      ['files', 'a.png'],
      ['modified', wall(2021, 2, 3, 4, 5)],
      ['files', 'b.png'],
    ]);
  });

  it('travels with a resumable upload', () => {
    createTusUpload({ file: photo('big.png', new Date(2023, 6, 14, 9, 30)), workspace: 'w1', parent: '', name: 'big.png', conflict: 'ask', onProgress: vi.fn(), onDone: vi.fn(), onError: vi.fn() });
    expect(created[0]?.metadata.modified).toBe(wall(2023, 7, 14, 9, 30));
  });
});

describe('a resumable upload that is refused', () => {
  const refuse = (status: number, headers: Record<string, string>, body: string) => {
    const onDone = vi.fn();
    const onError = vi.fn();
    createTusUpload({ id: 'aaaaaaaaaaaaaa1', file: photo('big.png', new Date(2023, 6, 14)), workspace: 'w1', parent: '', name: 'big.png', conflict: 'ask', onProgress: vi.fn(), onDone, onError });
    created[0]?.onError(Object.assign(new Error('tus: failed'), { originalResponse: { getStatus: () => status, getBody: () => body, getHeader: (name: string) => headers[name] } }));
    return { onDone, onError };
  };

  it('is done when the server says it has the file', () => {
    const { onDone, onError } = refuse(409, { 'X-Drift-Status': 'skipped', 'X-Drift-Item': 'i1', 'X-Drift-Name': 'big.png' }, 'ERR_DRIFT_settled: This file is already here');
    expect(onDone).toHaveBeenCalledWith(expect.objectContaining({ status: 'skipped', item: 'i1' }));
    expect(onError).not.toHaveBeenCalled();
    expect(created[0]?.metadata.id).toBe('aaaaaaaaaaaaaa1');
  });

  it('is a conflict when only the name is taken, and does not quote the page of a proxy', () => {
    expect(refuse(409, {}, 'ERR_DRIFT_name_taken: "big.png" already exists').onError).toHaveBeenCalledWith({ status: 409, message: '"big.png" already exists' });
    created.length = 0;
    expect(refuse(413, {}, '<html>nginx: Request Entity Too Large</html>').onError).toHaveBeenCalledWith({ status: 413, message: '' });
  });
});
