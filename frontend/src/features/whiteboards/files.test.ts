/**
 * @file files.test.ts
 * @description Tests how a board's images become `asset:<sha>` references: only new files are queued, and unreadable ones are skipped.
 * Used by: vitest.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BinaryFileData, BinaryFiles } from '@excalidraw/excalidraw/types';

const addAsset = vi.fn();
vi.mock('@/sync/uploadQueue', () => ({ addAsset: (blob: Blob) => addAsset(blob), resolveAssetUrl: vi.fn() }));

import { storeNewFiles } from './files';
import type { StoredFile } from './scene';

const PIXEL = 'data:image/png;base64,iVBORw0KGgo=';

function file(id: string, dataURL: string = PIXEL): BinaryFileData {
  return { id, mimeType: 'image/png', dataURL, created: 5 } as unknown as BinaryFileData;
}

beforeEach(() => {
  addAsset.mockReset();
  vi.stubGlobal('fetch', vi.fn(async () => ({ blob: async () => new Blob(['x']) })));
});

describe('storeNewFiles', () => {
  it('returns the same map when nothing is new', async () => {
    const stored: Record<string, StoredFile> = { a: { id: 'a', mimeType: 'image/png', created: 5, asset: 'asset:aa' } };
    const scene: BinaryFiles = { a: file('a') };
    expect(await storeNewFiles(scene, stored)).toBe(stored);
    expect(addAsset).not.toHaveBeenCalled();
  });

  it('queues a new image and records its asset reference', async () => {
    addAsset.mockResolvedValue('asset:bb');
    const next = await storeNewFiles({ b: file('b') }, {});
    expect(next.b).toEqual({ id: 'b', mimeType: 'image/png', created: 5, asset: 'asset:bb' });
  });

  it('leaves out an image that cannot be stored, to try again on the next save', async () => {
    addAsset.mockRejectedValue(new Error('disk full'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const next = await storeNewFiles({ c: file('c') }, {});
    expect(next).toEqual({});
  });
});
