/**
 * @file convert.test.ts
 * @description Tests the inline-asset conversions: "Save to drive" calls the save endpoint with the hash of an `asset:` source, and "Make inline copy" builds the reference from the file's current version.
 * Used by: Vitest.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useToastStore } from '@frameer/components';
import { makeItem } from '@/test-utils/items';

vi.mock('@/api/itemsApi', () => ({ saveAssetToDrive: vi.fn() }));
vi.mock('@/api/versionsApi', () => ({ listVersions: vi.fn() }));

const { hashOfAssetRef, inlineReferenceOfFile, saveInlineAssetToDrive } = await import('./convert');
const itemsApi = await import('@/api/itemsApi');
const versionsApi = await import('@/api/versionsApi');

const SHA = 'a'.repeat(64);
const input = { workspace: 'w', parent: 'folder', name: 'photo.png' };

beforeEach(() => {
  vi.clearAllMocks();
  useToastStore.getState().clearAll();
});

describe('hashOfAssetRef', () => {
  it('reads asset references only', () => {
    expect(hashOfAssetRef(`asset:${SHA}`)).toBe(SHA);
    expect(hashOfAssetRef('asset:')).toBeNull();
    expect(hashOfAssetRef('https://example.com/a.png')).toBeNull();
  });
});

describe('saveInlineAssetToDrive', () => {
  it('saves the asset as a file and says so', async () => {
    const file = makeItem({ id: 'f', type: 'file', name: 'photo.png' });
    vi.mocked(itemsApi.saveAssetToDrive).mockResolvedValue(file);
    expect(await saveInlineAssetToDrive(`asset:${SHA}`, input)).toBe(file);
    expect(itemsApi.saveAssetToDrive).toHaveBeenCalledWith(SHA, input);
    expect(useToastStore.getState().toasts.at(-1)).toMatchObject({ type: 'success', message: 'Saved photo.png to the drive' });
  });

  it('refuses a block that is not an inline asset and reports a failed request', async () => {
    expect(await saveInlineAssetToDrive('https://x/y.png', input)).toBeNull();
    expect(itemsApi.saveAssetToDrive).not.toHaveBeenCalled();
    vi.mocked(itemsApi.saveAssetToDrive).mockRejectedValue(new Error('no'));
    expect(await saveInlineAssetToDrive(`asset:${SHA}`, input)).toBeNull();
    expect(useToastStore.getState().toasts.at(-1)).toMatchObject({ type: 'error' });
  });
});

describe('inlineReferenceOfFile', () => {
  it('points at the content of the current version', async () => {
    vi.mocked(versionsApi.listVersions).mockResolvedValue([
      { id: 'v2', created: '', size: 1, mime: '', label: '', createdBy: '', createdByName: '', sha: 'bb', current: true },
      { id: 'v1', created: '', size: 1, mime: '', label: '', createdBy: '', createdByName: '', sha: 'aa', current: false },
    ]);
    expect(await inlineReferenceOfFile('f')).toBe('asset:bb');
  });

  it('reports a file without versions', async () => {
    vi.mocked(versionsApi.listVersions).mockResolvedValue([]);
    expect(await inlineReferenceOfFile('f')).toBeNull();
    expect(useToastStore.getState().toasts.at(-1)).toMatchObject({ type: 'error' });
  });
});
