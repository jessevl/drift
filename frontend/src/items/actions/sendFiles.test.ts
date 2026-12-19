/**
 * @file sendFiles.test.ts
 * @description Send: the share sheet gets the files when the browser can share them, otherwise (or when the sheet refuses) they download; closing the sheet is not an error.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeItem } from '@/test-utils/items';

const downloadItems = vi.fn();
vi.mock('@/items/actions/operations', () => ({ downloadItems: (items: unknown) => downloadItems(items) }));
vi.mock('@/api/downloadApi', () => ({ fetchItemBytes: () => Promise.resolve(new ArrayBuffer(4)) }));
vi.mock('@frameer/components', () => ({ toastError: vi.fn() }));

import { canSendCopy, canSendFiles, sendFiles } from './sendFiles';

const photo = makeItem({ id: 'p1', type: 'file', name: 'a.jpg', mime: 'image/jpeg', size: 4 });

function browser(share: unknown, canShare: unknown): void {
  Object.defineProperty(navigator, 'share', { value: share, configurable: true });
  Object.defineProperty(navigator, 'canShare', { value: canShare, configurable: true });
}

afterEach(() => {
  downloadItems.mockClear();
  Reflect.deleteProperty(navigator, 'share');
  Reflect.deleteProperty(navigator, 'canShare');
});

describe('sendFiles', () => {
  it('hands the files to the share sheet', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    browser(share, () => true);
    await sendFiles([photo]);
    expect(share).toHaveBeenCalledOnce();
    const sent = (share.mock.calls[0]?.[0] as { files: File[] }).files;
    expect(sent.map((f) => f.name)).toEqual(['a.jpg']);
    expect(downloadItems).not.toHaveBeenCalled();
  });

  it('downloads where files cannot be shared', async () => {
    expect(canSendFiles()).toBe(false);
    await sendFiles([photo]);
    expect(downloadItems).toHaveBeenCalledWith([photo]);
  });

  it('closing the sheet is not an error and downloads nothing', async () => {
    browser(vi.fn().mockRejectedValue(new DOMException('closed', 'AbortError')), () => true);
    await sendFiles([photo]);
    expect(downloadItems).not.toHaveBeenCalled();
  });

  it('downloads when the browser refuses the late share', async () => {
    browser(vi.fn().mockRejectedValue(new DOMException('late', 'NotAllowedError')), () => true);
    await sendFiles([photo]);
    expect(downloadItems).toHaveBeenCalledWith([photo]);
  });
});

describe('canSendCopy', () => {
  it('offers a copy of a real file only where the browser can share files', () => {
    expect(canSendCopy(photo)).toBe(false);
    browser(vi.fn(), () => true);
    expect(canSendCopy(photo)).toBe(true);
    expect(canSendCopy(makeItem({ id: 'f1', type: 'folder' }))).toBe(false);
    expect(canSendCopy(makeItem({ id: 'big', type: 'file', size: 200 * 1024 * 1024 }))).toBe(false);
    expect(canSendCopy(makeItem({ id: 'empty', type: 'file', size: 0 }))).toBe(false);
  });
});
