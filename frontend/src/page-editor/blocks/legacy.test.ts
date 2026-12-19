/**
 * @file legacy.test.ts
 * @description Legacy blocks open as the blocks that replace them: a Tabs block as one toggle per tab with the tab's lines inside
 * it (marks and links kept, in the tabs' order, ids from the old ones), an old Pdf block as an embed of the same inline file, and
 * the converted page reads back through the adapter as editable toggles and paragraphs while the stored page is not rewritten.
 */
import { describe, expect, it } from 'vitest';
import { blockMapToSlate, slateToBlockMap } from '../adapter';
import { splitLines, tabsToToggles, upgradeLegacyBlocks, type LegacyBlock } from './legacy';

const link = { id: 'l1', type: 'link', props: { url: '/i/abcdefghijklmno', nodeType: 'inline' }, children: [{ text: 'Recipes' }] };

const tabs: LegacyBlock = {
  id: 'tabs',
  type: 'Tabs',
  meta: { order: 1, depth: 0 },
  value: [
    {
      id: 'c',
      type: 'tabs-container',
      props: { activeTabId: 't2', nodeType: 'block' },
      children: [
        { id: 'list', type: 'tabs-list', children: [{ id: 't1', type: 'tabs-item-heading', children: [{ text: 'Plan', bold: true }] }, { id: 't2', type: 'tabs-item-heading', children: [{ text: '' }] }] },
        { id: 'p2', type: 'tabs-item-content', props: { referenceId: 't2' }, children: [{ text: 'second' }] },
        { id: 'p1', type: 'tabs-item-content', props: { referenceId: 't1' }, children: [{ text: 'one\n\ntwo ', italic: true }, link, { text: ' end' }] },
      ],
    },
  ],
};

describe('a Tabs block', () => {
  it('becomes a toggle per tab, in the tabs order, with each line of the tab as a paragraph inside', () => {
    const out = tabsToToggles(tabs, 'tabs');
    expect(out.map((b) => [b.id, b.type, b.meta.depth])).toEqual([
      ['tabs-tab0', 'Toggle', 0],
      ['tabs-tab0-0', 'Paragraph', 1],
      ['tabs-tab0-1', 'Paragraph', 1],
      ['tabs-tab0-2', 'Paragraph', 1],
      ['tabs-tab1', 'Toggle', 0],
      ['tabs-tab1-0', 'Paragraph', 1],
    ]);
    expect(out[0]?.value).toEqual([{ id: 'tabs-tab0-e', type: 'toggle', children: [{ text: 'Plan', bold: true }], props: { nodeType: 'block' } }]);
    expect((out[3]?.value[0] as { children: unknown[] }).children).toEqual([{ text: 'two ', italic: true }, link, { text: ' end' }]);
    expect((out[2]?.value[0] as { children: unknown[] }).children).toEqual([{ text: '' }]);
    // A tab without a title is named by its place.
    expect((out[4]?.value[0] as { children: unknown[] }).children).toEqual([{ text: 'Tab 2' }]);
  });

  it('keeps an empty tab as a toggle with nothing inside, and is the same every time it is read', () => {
    const empty: LegacyBlock = { ...tabs, value: [{ type: 'tabs-container', children: [{ type: 'tabs-list', children: [{ id: 'x', type: 'tabs-item-heading', children: [{ text: 'Only' }] }] }, { type: 'tabs-item-content', props: { referenceId: 'x' }, children: [{ text: '' }] }] }] };
    expect(tabsToToggles(empty, 'tabs').map((b) => b.type)).toEqual(['Toggle']);
    expect(tabsToToggles(tabs, 'tabs')).toEqual(tabsToToggles(tabs, 'tabs'));
  });

  it('splits lines keeping marks, empty lines as empty paragraphs', () => {
    expect(splitLines([{ text: 'a\nb', bold: true }, { text: 'c' }])).toEqual([[{ text: 'a', bold: true }], [{ text: 'b', bold: true }, { text: 'c' }]]);
    expect(splitLines([{ text: '\n' }])).toEqual([[{ text: '' }], [{ text: '' }]]);
  });

  it('opens as editable toggles and paragraphs between its neighbours; the stored page is saved converted only when written', () => {
    const para = (id: string, order: number, text: string) => ({ id, type: 'Paragraph', meta: { order, depth: 0 }, value: [{ id: `${id}-e`, type: 'paragraph', children: [{ text }], props: { nodeType: 'block' } }] });
    const doc = { a: para('a', 0, 'before'), tabs, z: para('z', 2, 'after') };
    const page = blockMapToSlate(doc);
    expect(page.nodes.map((n) => [n.blockType, n.depth, n.value === undefined])).toEqual([
      ['Paragraph', 0, true],
      ['Toggle', 0, true],
      ['Paragraph', 1, true],
      ['Paragraph', 1, true],
      ['Paragraph', 1, true],
      ['Toggle', 0, true],
      ['Paragraph', 1, true],
      ['Paragraph', 0, true],
    ]);
    const written = slateToBlockMap(page.nodes, page.sidecar, doc);
    expect(written.tabs).toBeUndefined();
    expect(Object.values(written).map((b) => (b as { meta: { order: number } }).meta.order)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });
});

describe('an old Pdf block', () => {
  it('opens as an embed of the same inline file', () => {
    const pdf: LegacyBlock = { id: 'p', type: 'Pdf', meta: { order: 0, depth: 0 }, value: [{ id: 'e', type: 'pdf', children: [{ text: '' }], props: { nodeType: 'void', src: 'asset:abc', name: 'spec.pdf', size: 3 } }] };
    const [out] = upgradeLegacyBlocks([{ key: 'p', block: pdf }]);
    expect(out?.block.type).toBe('ItemEmbed');
    expect(out?.block.value).toEqual([{ id: 'e', type: 'item-embed', children: [{ text: '' }], props: { nodeType: 'void', itemId: '', display: 'preview', src: 'asset:abc', name: 'spec.pdf', size: 3 } }]);
  });
});
