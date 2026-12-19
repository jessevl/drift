/**
 * @file serializeParity.test.ts
 * @description The HTML the page writes for each block it copies (driftClipboard blockHtml): a fixed format, since other Drift pages
 * and other programs read it. `testdata/copiedHtml.json` is what Yoopta's plugins write for the same blocks: every block type, with every mark, a highlight and a link, at a depth and an alignment; '' for
 * the types that write none (embeds, bookmarks, links, contents).
 * @vitest-environment jsdom
 */
import { describe, expect, it } from 'vitest';
import { blockHtml } from './driftClipboard';
import type { StoredBlockData } from './htmlToBlocks';
import copiedHtml from './testdata/copiedHtml.json';

const text = [
  { text: 'Plain ' },
  { text: 'every mark', bold: true, italic: true, strike: true, underline: true, code: true },
  { text: ' lit', highlight: { color: 'red', backgroundColor: 'yellow' } },
  { id: 'l', type: 'link', props: { url: 'https://example.org/', target: '_blank', rel: 'noreferrer' }, children: [{ text: 'a link', italic: true }] },
];
const el = (type: string, props: Record<string, unknown> = { nodeType: 'block' }, children: unknown[] = text) => [{ id: 'e', type, props, children }];

/** One block of every type the page has, as Drift stores it. */
const BLOCKS: Array<[string, unknown[]]> = [
  ['Paragraph', el('paragraph')],
  ['HeadingOne', el('heading-one')],
  ['HeadingTwo', el('heading-two')],
  ['HeadingThree', el('heading-three')],
  ['BulletedList', el('bulleted-list')],
  ['NumberedList', el('numbered-list')],
  ['TodoList', el('todo-list', { nodeType: 'block', checked: true })],
  ['Blockquote', el('blockquote')],
  ['Callout', el('callout', { nodeType: 'block', theme: 'info' })],
  ['Callout', el('callout', { nodeType: 'block' })],
  ['Code', el('code', { nodeType: 'void', language: 'ts' }, [{ text: 'a < b && c' }])],
  ['Toggle', el('toggle', { nodeType: 'block' }, [{ text: 'Open <me>' }])],
  ['Divider', el('divider', { nodeType: 'void', theme: 'dashed', color: '#123456' }, [{ text: '' }])],
  ['Image', el('image', { nodeType: 'void', src: 'asset:abc', alt: 'A dot', fit: 'cover', sizes: { width: 320, height: 200 } }, [{ text: '' }])],
  [
    'AdvancedTable',
    [
      {
        id: 't',
        type: 'table',
        props: { headerRow: true },
        children: [
          { id: 'r1', type: 'table-row', children: [{ id: 'c1', type: 'table-data-cell', children: [{ text: 'Name' }] }, { id: 'c2', type: 'table-data-cell', children: [{ text: 'Qty' }] }] },
          { id: 'r2', type: 'table-row', children: [{ id: 'c3', type: 'table-data-cell', children: [{ text: 'Milk' }] }, { id: 'c4', type: 'table-data-cell', children: [{ text: '2' }] }] },
        ],
      },
    ],
  ],
  ['TableOfContents', el('table-of-contents', { nodeType: 'void' }, [{ text: '' }])],
  ['Bookmark', el('bookmark', { nodeType: 'void', url: 'https://example.org' }, [{ text: '' }])],
  ['InternalLink', el('internal-link', { nodeType: 'void', itemId: 'x' }, [{ text: '' }])],
  ['ItemEmbed', el('item-embed', { nodeType: 'void', itemId: 'x' }, [{ text: '' }])],
];

const EXPECTED: Record<string, string> = copiedHtml;

describe('the HTML of a copied block', () => {
  for (const [type, value] of BLOCKS) {
    for (const meta of [{ order: 0, depth: 0 }, { order: 0, depth: 2, align: 'right' }]) {
      const name = `${type} ${JSON.stringify((value[0] as { props?: unknown }).props ?? {})} at depth ${meta.depth}`;
      it(name, () => {
        const block = { id: 'b', type, meta, value } as StoredBlockData;
        expect(blockHtml(block)).toBe(EXPECTED[name]);
      });
    }
  }

  it('escapes the text of a line', () => {
    const block = { id: 'b', type: 'Paragraph', meta: { order: 0, depth: 0 }, value: el('paragraph', { nodeType: 'block' }, [{ text: '<b>&' }]) } as StoredBlockData;
    expect(blockHtml(block)).toContain('&lt;b&gt;&amp;');
  });
});
