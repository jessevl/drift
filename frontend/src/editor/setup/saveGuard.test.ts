/**
 * @file saveGuard.test.ts
 * @description The save guard finds the blocks a save would empty although the person did not change them, and lets real deletions through.
 */
import { describe, expect, it } from 'vitest';
import type { StoredPage } from '@/editor/stored';
import { hollowedBlocks } from './saveGuard';

const block = (id: string, text: string, order: number, type = 'Paragraph') => ({
  id,
  type,
  meta: { order, depth: 0 },
  value: [{ id: `e-${id}`, type: type.toLowerCase(), children: [{ text }], props: { nodeType: 'block' } }],
});

describe('hollowedBlocks', () => {
  const before = { h: block('h', 'Section 1', 0, 'HeadingTwo'), p: block('p', 'Some words here', 1), e: block('e', '', 2) } as unknown as StoredPage;

  it('names blocks with text that come out empty when the person did not change them', () => {
    const after = { ...before, h: block('h', '', 0, 'HeadingTwo'), p: block('p', ' ', 1) } as unknown as StoredPage;
    expect(hollowedBlocks(before, after, () => false)).toEqual(['h', 'p']);
  });

  it('lets through a block the person emptied, a block that was empty, blocks left as they were and blocks deleted', () => {
    const after = { h: block('h', '', 0, 'HeadingTwo'), e: block('e', '', 1) } as unknown as StoredPage;
    expect(hollowedBlocks(before, after, (id) => id === 'h')).toEqual([]);
    expect(hollowedBlocks(before, before, () => false)).toEqual([]);
  });

  it('reads text inside nested elements (a list, a table)', () => {
    const nested = { t: { ...block('t', '', 0, 'Table'), value: [{ id: 'r', type: 'table', children: [{ type: 'row', children: [{ type: 'cell', children: [{ text: 'cell' }] }] }] }] } } as unknown as StoredPage;
    const emptied = { t: block('t', '', 0, 'Table') } as unknown as StoredPage;
    expect(hollowedBlocks(nested, emptied, () => false)).toEqual(['t']);
  });
});
