/**
 * @file archiveTree.test.ts
 * @description Tests the zip tree: folders before files, natural name order, folder sizes as the total below, folders made up from paths, and children listed only for open folders.
 * Used by: Vitest.
 */
import { describe, expect, it } from 'vitest';
import { entryPreviewKind, treeRows } from './archiveTree';

const entries = [
  { path: 'docs/guide.txt', size: 10, dir: false },
  { path: 'docs/deep/readme.md', size: 5, dir: false },
  { path: 'top10.txt', size: 1, dir: false },
  { path: 'top2.txt', size: 2, dir: false },
  { path: 'empty', size: 0, dir: true },
];

describe('treeRows', () => {
  it('lists the top level with folders first and numbers in natural order', () => {
    const rows = treeRows(entries, new Set());
    expect(rows.map((r) => r.path)).toEqual(['docs', 'empty', 'top2.txt', 'top10.txt']);
  });

  it('makes up folders the archive does not list, and totals their sizes', () => {
    const [docs] = treeRows(entries, new Set());
    expect(docs).toMatchObject({ path: 'docs', dir: true, size: 15, children: 2 });
  });

  it('lists the children of open folders only, indented by depth', () => {
    const rows = treeRows(entries, new Set(['docs', 'docs/deep']));
    expect(rows.map((r) => [r.path, r.depth])).toEqual([
      ['docs', 0],
      ['docs/deep', 1],
      ['docs/deep/readme.md', 2],
      ['docs/guide.txt', 1],
      ['empty', 0],
      ['top2.txt', 0],
      ['top10.txt', 0],
    ]);
  });
});

describe('entryPreviewKind', () => {
  it('previews pictures and text, nothing else, and nothing over the limit', () => {
    expect(entryPreviewKind('img/Pic.PNG', 10)).toBe('image');
    expect(entryPreviewKind('docs/guide.txt', 10)).toBe('text');
    expect(entryPreviewKind('src/main.rs', 10)).toBe('text');
    expect(entryPreviewKind('bin/tool.exe', 10)).toBeNull();
    expect(entryPreviewKind('Makefile', 10)).toBeNull();
    expect(entryPreviewKind('a.dir/readme', 10)).toBeNull();
    expect(entryPreviewKind('big.txt', 81 << 20)).toBeNull();
  });
});
