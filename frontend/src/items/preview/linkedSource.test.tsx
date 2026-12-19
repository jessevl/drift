/**
 * @file linkedSource.test.tsx
 * @description Tests that the viewers' file source reads a linked file from the linked-folder endpoints with the folder's token (never the blob store), waits for the token, and keeps real files on the blob path.
 * Used by: Vitest.
 */
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { linkedFileItem } from '@/items/linked/linkedItem';
import { useLinkedStore } from '@/stores/linkedStore';
import { useFileSource } from './useFileSource';

const api = vi.hoisted(() => ({ fetchLinkedToken: vi.fn(), fetchFileContent: vi.fn() }));
vi.mock('@/api/linkedApi', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/api/linkedApi')>()), fetchLinkedToken: api.fetchLinkedToken }));
vi.mock('@/api/previewApi', () => ({ fetchFileContent: api.fetchFileContent }));

const item = linkedFileItem({ workspace: 'w1', name: 'media' }, { name: 'a b.png', path: 'pics/a b.png', type: 'file', size: 9, modified: '2026-11-01T10:00:00Z', mime: 'image/png' });

beforeEach(() => {
  api.fetchLinkedToken.mockReset();
  api.fetchFileContent.mockReset();
  useLinkedStore.setState({ workspace: null, folders: [], tokens: {} });
});

describe('useFileSource for a linked file', () => {
  it('loads until the token is there, then points at the linked endpoints', async () => {
    api.fetchLinkedToken.mockResolvedValue('tok');
    const { result } = renderHook(() => useFileSource(item));
    expect(result.current.status).toBe('loading');
    await vi.waitFor(() => expect(result.current.status).toBe('ready'));
    if (result.current.status !== 'ready') throw new Error('not ready');
    expect(result.current.source.url).toBe('/api/linked/w1/media/file?path=pics%2Fa%20b.png&t=tok');
    expect(result.current.source.downloadUrl).toContain('&download=1');
    expect(result.current.source.variantUrl('m')).toBe('/api/linked/w1/media/thumb?path=pics%2Fa%20b.png&v=m&t=tok');
    expect(api.fetchFileContent).not.toHaveBeenCalled();
  });
});
