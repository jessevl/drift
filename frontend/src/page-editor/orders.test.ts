/**
 * @file orders.test.ts
 * @description The stored orders a page keeps when it is written back: unchanged when the blocks keep their order (gaps too), new
 * blocks fitted in after their neighbour, moved blocks renumbered, and always strictly increasing; and the sync patch the first save
 * of a page with gaps in its orders makes (sync/blockDiff): the edited block alone.
 */
import { describe, expect, it } from 'vitest';
import { extractChangedBlocks } from '@/sync/blockDiff';
import { blockMapToSlate, slateToBlockMap, type BlockMap } from './adapter';
import { assignOrders } from './orders';
import { savedSidecar } from './pageDoc';
import type { BlockElement } from './types';

const increasing = (orders: number[]) => orders.every((order, i) => i === 0 || order > (orders[i - 1] ?? -1));

describe('assignOrders', () => {
  it('keeps the stored orders, gaps included, when nothing moved', () => {
    expect(assignOrders([0, 3, 4, 10])).toEqual([0, 3, 4, 10]);
  });

  it('numbers a new block after the block before it, keeping the others where the gap allows', () => {
    expect(assignOrders([0, 3, undefined, 10])).toEqual([0, 3, 4, 10]);
    expect(assignOrders([undefined, 0, 1])).toEqual([0, 1, 2]);
  });

  it('moves later blocks up only as far as a run of new blocks reaches', () => {
    expect(assignOrders([0, 1, undefined, undefined, 2, 9])).toEqual([0, 1, 2, 3, 4, 9]);
  });

  it('renumbers only a block that moved', () => {
    // The block stored at 5 moved to the front.
    expect(assignOrders([5, 0, 2, 7])).toEqual([0, 1, 2, 7]);
    expect(assignOrders([0, 7, 2, 5])).toEqual([0, 1, 2, 5]);
  });

  it('is always strictly increasing', () => {
    for (const stored of [[3, 3, 3], [2, 1, 0], [undefined, 0, undefined, 0], [1.5, 1.5, 2]]) expect(increasing(assignOrders(stored))).toBe(true);
  });
});

describe('the sync patch of a save', () => {
  /** A page of `count` paragraphs stored with orders 0, 2, 4... (a page Yoopta left gaps in). */
  function gappedPage(count: number): BlockMap {
    const doc: BlockMap = {};
    for (let i = 0; i < count; i++) doc[`b${i}`] = { id: `b${i}`, type: 'Paragraph', meta: { order: i * 2, depth: 0 }, value: [{ id: `e${i}`, type: 'paragraph', children: [{ text: `line ${i}` }], props: { nodeType: 'block' } }] };
    return doc;
  }
  /** The patch between the stored document and the editor's nodes written back as usePageSave writes them. */
  function patch(doc: BlockMap, edit: (nodes: BlockElement[]) => BlockElement[]) {
    const page = blockMapToSlate(doc);
    const written = slateToBlockMap(edit(structuredClone(page.nodes)), savedSidecar(page.sidecar), doc);
    return extractChangedBlocks(JSON.stringify(doc), JSON.stringify(written));
  }
  const retext = (node: BlockElement, text: string): BlockElement => ({ ...node, children: [{ ...(node.children[0] as object), children: [{ text }] } as BlockElement['children'][number]] });

  it('sends only the edited block when one line of a page with gaps is typed in', () => {
    const changes = patch(gappedPage(40), (nodes) => nodes.map((node, i) => (i === 10 ? retext(node, 'typed') : node)));
    expect(Object.keys(changes.blocks)).toEqual(['b10']);
    expect(changes.orderOnlyChanges).toEqual({});
    expect(changes.deleted).toEqual([]);
  });

  it('sends only the new block when a line is added where the orders have a gap', () => {
    const changes = patch(gappedPage(40), (nodes) => [...nodes.slice(0, 11), retext({ ...(nodes[10] as BlockElement), blockId: 'fresh' }, 'new'), ...nodes.slice(11)]);
    expect(Object.keys(changes.blocks)).toEqual(['fresh']);
    expect(changes.orderOnlyChanges).toEqual({});
  });

  it('sends a moved block as an order change alone', () => {
    const changes = patch(gappedPage(40), (nodes) => {
      const moved = nodes.splice(30, 1);
      nodes.splice(5, 0, ...moved);
      return nodes;
    });
    expect(changes.blocks).toEqual({});
    expect(changes.orderOnlyChanges).toEqual({ b30: 9 });
  });
});
