/**
 * @file embedRemoval.test.ts
 * @description "Delete file too": only the person's own removal of an item's last embed is reported (not an Undo, a remote
 * document, a block moved within the change, or an embed still on the page elsewhere), and folders, the page itself and its
 * folders are never offered.
 */
import { Transforms, type Descendant } from 'slate';
import { HistoryEditor } from 'slate-history';
import { describe, expect, it } from 'vitest';
import type { Item } from '@/items/types';
import { createBlockEditor } from './createBlockEditor';
import { embeddedIds, mayOffer, watchEmbedRemoval } from './embedRemoval';

const para = (id: string, text: string): Descendant =>
  ({ type: 'block', blockId: id, blockType: 'Paragraph', depth: 0, children: [{ type: 'paragraph', id: `${id}e`, children: [{ text }] }] }) as unknown as Descendant;
const embed = (id: string, itemId: string): Descendant =>
  ({ type: 'block', blockId: id, blockType: 'ItemEmbed', depth: 0, value: [{ type: 'item-embed', id: `${id}e`, props: { nodeType: 'void', itemId, display: 'card' }, children: [{ text: '' }] }], children: [{ text: '' }] }) as unknown as Descendant;

function setup(nodes: Descendant[]) {
  const editor = createBlockEditor();
  editor.children = nodes;
  const seen: string[][] = [];
  watchEmbedRemoval(editor, (ids) => seen.push(ids));
  return { editor, seen, flush: () => new Promise<void>((resolve) => queueMicrotask(resolve)) };
}

describe('embedRemoval', () => {
  it('finds the embedded ids in a node', () => {
    expect(embeddedIds(embed('a', 'item1') as never)).toEqual(['item1']);
    expect(embeddedIds(para('p', 'x') as never)).toEqual([]);
  });

  it("reports the person's removal of an item's last embed", async () => {
    const { editor, seen, flush } = setup([para('p', 'x'), embed('a', 'item1')]);
    Transforms.removeNodes(editor, { at: [1] });
    await flush();
    expect(seen).toEqual([['item1']]);
  });

  it('reports nothing while another embed of the item stays, or for an Undo or a remote change', async () => {
    const { editor, seen, flush } = setup([embed('a', 'item1'), embed('b', 'item1'), embed('c', 'item2')]);
    Transforms.removeNodes(editor, { at: [0] });
    await flush();
    expect(seen).toEqual([]);
    if (HistoryEditor.isHistoryEditor(editor)) HistoryEditor.withoutSaving(editor, () => Transforms.removeNodes(editor, { at: [1] }));
    await flush();
    expect(seen).toEqual([]);
  });

  it('reports nothing for a block removed and put back in the same change', async () => {
    const { editor, seen, flush } = setup([para('p', 'x'), embed('a', 'item1')]);
    const block = editor.children[1];
    Transforms.removeNodes(editor, { at: [1] });
    if (block) Transforms.insertNodes(editor, block, { at: [1] });
    await flush();
    expect(seen).toEqual([]);
  });

  it('never offers a folder, the page itself or a folder the page is in', () => {
    const item = (id: string, type: Item['type']) => ({ id, type }) as Item;
    expect(mayOffer(item('w', 'whiteboard'), 'page', '/f1/f2/')).toBe(true);
    expect(mayOffer(item('f', 'folder'), 'page', '/f1/')).toBe(false);
    expect(mayOffer(item('page', 'page'), 'page', '/f1/')).toBe(false);
    expect(mayOffer(item('f1', 'page'), 'page', '/f1/f2/')).toBe(false);
    expect(mayOffer(null, 'page', '')).toBe(false);
  });
});
