/**
 * @file runImport.test.ts
 * @description Tests creating an import plan through the items store actions: folders, pages with documents, subpages of a page, ordering and failures.
 * Used by: Vitest.
 */
import { describe, expect, it, vi } from 'vitest';
import type { Item } from '@/items/types';
import { planMarkdownImport } from './markdown';
import { runImport, type ImportApi } from './runImport';

function fakeApi(failOn?: string) {
  const calls: string[] = [];
  let n = 0;
  const item = (id: string, parent: string): Item => ({ id, parent }) as Item;
  const api: ImportApi = {
    createItem: vi.fn(async (input) => {
      if (input.name === failOn) throw new Error('refused');
      const id = `i${++n}`;
      calls.push(`create ${input.type} ${input.name} in ${input.parent}${input.doc ? ' +doc' : ''}`);
      return item(id, input.parent ?? '');
    }),
    addSubpage: vi.fn(async (pageId, name) => {
      if (name === failOn) throw new Error('refused');
      const id = `i${++n}`;
      calls.push(`subpage ${name} of ${pageId}`);
      return item(id, `folder-of-${pageId}`);
    }),
    updateItem: vi.fn(async (id, updates) => {
      calls.push(`update ${id} ${updates.doc ? '+doc' : ''}`);
    }),
  };
  return { api, calls };
}

describe('runImport', () => {
  it('creates folders, pages and subpages in order', async () => {
    const plan = planMarkdownImport([
      { path: 'Notes/a.md', text: 'alpha' },
      { path: 'Notes/Project/README.md', text: 'about' },
      { path: 'Notes/Project/plan.md', text: 'the plan' },
    ]);
    const { api, calls } = fakeApi();
    const progress: number[] = [];
    const outcome = await runImport(plan, 'pages', api, (n) => progress.push(n));
    expect(calls).toEqual([
      'create folder Notes in pages',
      'create page a in i1 +doc',
      'create page Project in i1 +doc',
      'subpage plan of i3',
      'update i4 +doc',
    ]);
    expect(outcome).toEqual({ created: 4, failed: [] });
    expect(progress).toEqual([1, 2, 3, 4]);
  });

  it('leaves out the document of an empty page and carries on after a failure', async () => {
    const plan = planMarkdownImport([
      { path: 'empty.md', text: '' },
      { path: 'bad.md', text: 'x' },
      { path: 'good.md', text: 'y' },
    ]);
    const { api, calls } = fakeApi('bad');
    const outcome = await runImport(plan, '', api);
    expect(calls).toEqual(['create page empty in ', 'create page good in  +doc']);
    expect(outcome.created).toBe(2);
    expect(outcome.failed).toEqual([{ name: 'bad', reason: 'refused' }]);
  });
});
