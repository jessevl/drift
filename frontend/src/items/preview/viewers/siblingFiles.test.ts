/**
 * @file siblingFiles.test.ts
 * @description Tests that relative image paths resolve through the folder tree: subfolders, `..`, case-insensitive names, and no way out of the workspace root.
 * Used by: Vitest.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Item } from '@/items/types';
import { relativePathOf, type RelativePath } from './markdownRender';

// root > docs > notes (the open file's folder); root > docs > img > Pic.png; root > top.png
const tree: Record<string, { parent: string; name: string; type: 'file' | 'folder' }> = {
  docs: { parent: '', name: 'docs', type: 'folder' },
  notes: { parent: 'docs', name: 'notes', type: 'folder' },
  img: { parent: 'docs', name: 'img', type: 'folder' },
  pic: { parent: 'img', name: 'Pic.png', type: 'file' },
  top: { parent: '', name: 'top.png', type: 'file' },
  sib: { parent: 'notes', name: 'sib.png', type: 'file' },
};
const asItem = (id: string): Item => ({ id, ...tree[id], workspace: 'w', thumbs: '' }) as unknown as Item;

vi.mock('@/api/itemsApi', () => ({
  fetchItem: vi.fn(async (id: string) => (tree[id] ? asItem(id) : null)),
  fetchChildren: vi.fn(async (folder: string, _ws: string, query: { types?: string[] }) => ({
    items: Object.keys(tree)
      .filter((id) => tree[id]?.parent === (folder === 'root' ? '' : folder) && query.types?.includes(tree[id]?.type ?? ''))
      .map(asItem),
    nextCursor: null,
  })),
}));
vi.mock('../useFileSource', () => ({
  loadFileContent: vi.fn(async (item: Item) => ({ sha: `sha-${item.id}`, id: item.id })),
  buildSource: vi.fn((content: { id: string }) => ({ url: `url:${content.id}` })),
}));
vi.mock('@/stores/thumbTokenStore', () => ({
  isFresh: (entry: unknown) => entry !== undefined,
  useThumbTokenStore: { getState: () => ({ tokens: new Proxy({}, { get: () => ({ token: 't' }) }), request: () => undefined }), subscribe: () => () => undefined },
}));

import { relativeUrls } from './siblingFiles';

describe('relativeUrls', () => {
  beforeEach(() => vi.clearAllMocks());
  const from = { parent: 'notes', workspace: 'w' };
  const want = (...srcs: string[]) => new Map(srcs.flatMap((s) => { const p = relativePathOf(s); return p ? [[s, p] as [string, RelativePath]] : []; }));

  it('finds siblings, files in subfolders and files above, ignoring case', async () => {
    const urls = await relativeUrls(from, want('sib.png', '../img/pic.PNG', '../../top.png', './SIB.png'));
    expect(Object.fromEntries(urls)).toEqual({ 'sib.png': 'url:sib', '../img/pic.PNG': 'url:pic', '../../top.png': 'url:top', './SIB.png': 'url:sib' });
  });

  it('leaves out missing files, missing folders and paths above the workspace root', async () => {
    const urls = await relativeUrls(from, want('nope.png', 'ghost/pic.png', '../../../top.png', '../../../../top.png'));
    expect(urls.size).toBe(0);
  });
});
