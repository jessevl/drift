/**
 * @file leadingTitle.test.ts
 * @description absorbLeadingTitle: a heading equal to the name goes, a different one stays, and the rest is renumbered.
 */
import { describe, expect, it } from 'vitest';
import type { StoredPage } from '@/editor/stored';
import { absorbLeadingTitle } from './leadingTitle';

function block(id: string, type: string, text: string, order: number): StoredPage[string] {
  return { id, type, meta: { order, depth: 0 }, value: [{ id: `e-${id}`, type: 'x', children: [{ text }], props: { nodeType: 'block' } }] } as StoredPage[string];
}

const doc = (title: string): StoredPage => ({ a: block('a', 'HeadingOne', title, 0), b: block('b', 'Paragraph', 'Body', 1), c: block('c', 'HeadingTwo', 'More', 2) });

describe('absorbLeadingTitle', () => {
  it('takes out a first H1 equal to the name, ignoring case and spacing, and renumbers', () => {
    const { blocks, absorbed } = absorbLeadingTitle(doc('  welcome  TO drift '), 'Welcome to Drift');
    expect(absorbed).toBe(true);
    expect(Object.keys(blocks)).toEqual(['b', 'c']);
    expect(blocks.b?.meta.order).toBe(0);
    expect(blocks.c?.meta.order).toBe(1);
  });

  it('keeps an H1 that differs from the name', () => {
    const input = doc('A different heading');
    const { blocks, absorbed } = absorbLeadingTitle(input, 'Welcome to Drift');
    expect(absorbed).toBe(false);
    expect(blocks).toBe(input);
  });

  it('keeps a matching heading that is not first, or not an H1', () => {
    const second: StoredPage = { b: block('b', 'Paragraph', 'Body', 0), a: block('a', 'HeadingOne', 'Name', 1) };
    expect(absorbLeadingTitle(second, 'Name').absorbed).toBe(false);
    const h2: StoredPage = { a: block('a', 'HeadingTwo', 'Name', 0) };
    expect(absorbLeadingTitle(h2, 'Name').absorbed).toBe(false);
  });

  it('keeps a heading that sits in a column', () => {
    const stored = JSON.stringify({ __rowLayout: { blocks: { a: { groupId: 'g', columnIndex: 0, orderInColumn: 0 } }, groups: {} } });
    expect(absorbLeadingTitle(doc('Name'), 'Name', stored).absorbed).toBe(false);
  });

  it('leaves no blocks when the heading was all there was', () => {
    const { blocks, absorbed } = absorbLeadingTitle({ a: block('a', 'HeadingOne', 'Name', 0) }, 'Name');
    expect(absorbed).toBe(true);
    expect(Object.keys(blocks)).toEqual([]);
  });
});
