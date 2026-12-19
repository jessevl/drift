/**
 * @file adapter.test.ts
 * @description The stored block map to one Slate document and back: every text block type, marks and links, depth, extra meta,
 * opaque blocks (tables, pictures, embeds, tabs, toggles, malformed blocks), the column layout and granular table keys, and the
 * shapes the server's starter pages and the e2e helpers write.
 */
import { describe, expect, it } from 'vitest';
import { blockMapToSlate, slateToBlockMap, type BlockMap } from './adapter';
import { isBlockElement } from './types';

type Leaf = { text: string } & Record<string, unknown>;

function block(id: string, type: string, element: string, order: number, children: unknown[], extra: { depth?: number; props?: Record<string, unknown> } = {}) {
  return { id, type, meta: { order, depth: extra.depth ?? 0 }, value: [{ id: `${id}-e`, type: element, children, props: extra.props ?? { nodeType: 'block' } }] };
}
const t = (text: string, marks: Record<string, unknown> = {}): Leaf => ({ text, ...marks });

/** Every block type the kernel edits, with marks, a link and nesting. */
function everyTextBlock(): BlockMap {
  const blocks = [
    block('p', 'Paragraph', 'paragraph', 0, [t('plain '), t('bold', { bold: true }), t(' '), t('it', { italic: true }), t(' '), t('u', { underline: true }), t(' '), t('s', { strike: true }), t(' '), t('c', { code: true })]),
    block('h1', 'HeadingOne', 'heading-one', 1, [t('One')]),
    block('h2', 'HeadingTwo', 'heading-two', 2, [t('Two')]),
    block('h3', 'HeadingThree', 'heading-three', 3, [t('Three')]),
    block('ul', 'BulletedList', 'bulleted-list', 4, [t('bullet')]),
    block('ul2', 'BulletedList', 'bulleted-list', 5, [t('nested')], { depth: 2 }),
    block('ol', 'NumberedList', 'numbered-list', 6, [t('first')]),
    block('todo', 'TodoList', 'todo-list', 7, [t('done')], { props: { nodeType: 'block', checked: true } }),
    block('q', 'Blockquote', 'blockquote', 8, [t('quote')]),
    block('call', 'Callout', 'callout', 9, [t('note')], { props: { nodeType: 'block', theme: 'info' } }),
    block('code', 'Code', 'code', 10, [t('const a = 1;\nconst b = 2;')], { props: { nodeType: 'block', language: 'ts' } }),
    block('link', 'Paragraph', 'paragraph', 11, [t('see '), { id: 'l1', type: 'link', props: { url: '/i/abc', target: '_self', nodeType: 'inline' }, children: [t('there')] }, t('')]),
    { id: 'div', type: 'Divider', meta: { order: 12, depth: 0 }, value: [{ id: 'div-e', type: 'divider', props: { nodeType: 'void', theme: 'solid', color: '#EFEFEE' }, children: [t('')] }] },
  ];
  return Object.fromEntries(blocks.map((b) => [b.id, b]));
}

describe('blockMapToSlate and slateToBlockMap', () => {
  it('round-trips every text block type, marks, links and depth unchanged', () => {
    const doc = everyTextBlock();
    const page = blockMapToSlate(doc);
    expect(page.nodes.map((n) => n.blockId)).toEqual(['p', 'h1', 'h2', 'h3', 'ul', 'ul2', 'ol', 'todo', 'q', 'call', 'code', 'link', 'div']);
    expect(slateToBlockMap(page.nodes, page.sidecar)).toEqual(doc);
  });

  it('gives each top-level node the block id, type and depth, and the stored value as its children', () => {
    const doc = everyTextBlock();
    const nested = blockMapToSlate(doc).nodes[5];
    expect(nested).toMatchObject({ type: 'block', blockId: 'ul2', blockType: 'BulletedList', depth: 2 });
    expect(nested?.children).toBe((doc.ul2 as { value: unknown[] }).value);
    expect(nested?.value).toBeUndefined();
  });

  it('keeps the stored order, not the key order, and renumbers it from 0', () => {
    const doc = { b: block('b', 'Paragraph', 'paragraph', 7, [t('second')]), a: block('a', 'Paragraph', 'paragraph', 3, [t('first')]) };
    const page = blockMapToSlate(doc);
    expect(page.nodes.map((n) => n.blockId)).toEqual(['a', 'b']);
    const out = slateToBlockMap(page.nodes, page.sidecar) as Record<string, { meta: { order: number } }>;
    expect([out.a?.meta.order, out.b?.meta.order]).toEqual([0, 1]);
  });

  it('passes blocks it cannot edit through as void blocks, untouched', () => {
    const table = { id: 'tbl', type: 'AdvancedTable', meta: { order: 1, depth: 0 }, value: [{ id: 'table', type: 'table', props: { headerRow: true }, children: [{ id: 'r1', text: 'row' }] }] };
    const image = { id: 'img', type: 'Image', meta: { order: 2, depth: 0 }, value: [{ id: 'i', type: 'image', props: { src: 'asset:abc', nodeType: 'void' }, children: [t('')] }] };
    // A type this editor does not know (Tabs opens as toggles: blocks/legacy.test).
    const tabs = { id: 'tabs', type: 'FutureBlock', meta: { order: 3, depth: 1 }, value: [{ id: 'x', type: 'future-container', children: [{ id: 'y', type: 'future-item', children: [t('A')] }] }] };
    const twoElements = { id: 'two', type: 'Paragraph', meta: { order: 4, depth: 0 }, value: [{ id: 'a', type: 'paragraph', children: [t('a')] }, { id: 'b', type: 'paragraph', children: [t('b')] }] };
    const foreignInline = block('fi', 'Paragraph', 'paragraph', 5, [t('x'), { id: 'm', type: 'mention', children: [t('@me')] }, t('')]);
    const doc = { p: block('p', 'Paragraph', 'paragraph', 0, [t('text')]), tbl: table, img: image, tabs, two: twoElements, fi: foreignInline };
    const page = blockMapToSlate(doc);
    const voids = page.nodes.filter((n) => n.value !== undefined).map((n) => n.blockId);
    expect(voids).toEqual(['tbl', 'img', 'tabs', 'two', 'fi']);
    expect(page.nodes[1]?.children).toEqual([{ text: '' }]);
    expect(slateToBlockMap(page.nodes, page.sidecar)).toEqual(doc);
  });

  it('keeps stored orders with gaps when written back against the stored document, and numbers only new blocks', () => {
    const doc = { a: block('a', 'Paragraph', 'paragraph', 0, [t('a')]), b: block('b', 'Paragraph', 'paragraph', 5, [t('b')]), c: block('c', 'Paragraph', 'paragraph', 9, [t('c')]) };
    const page = blockMapToSlate(doc);
    expect(slateToBlockMap(page.nodes, page.sidecar, doc)).toEqual(doc);
    const fresh = { ...page.nodes[0], blockId: 'n' } as (typeof page.nodes)[number];
    const out = slateToBlockMap([page.nodes[0], page.nodes[1], fresh, page.nodes[2]].filter((n) => n !== undefined), page.sidecar, doc) as Record<string, { meta: { order: number } }>;
    expect([out.a?.meta.order, out.b?.meta.order, out.n?.meta.order, out.c?.meta.order]).toEqual([0, 5, 6, 9]);
  });

  it('carries the column layout, granular table keys and typeless leftovers in the sidecar', () => {
    const layout = { blocks: { a: { groupId: 'g', columnIndex: 0, orderInColumn: 0 }, b: { groupId: 'g', columnIndex: 1, orderInColumn: 0 } }, groups: { g: { columnCount: 2, columnWidths: [0.5, 0.5] } } };
    const doc = {
      a: block('a', 'Paragraph', 'paragraph', 0, [t('left')]),
      b: block('b', 'Paragraph', 'paragraph', 1, [t('right')]),
      __rowLayout: layout,
      'tbl:row:r1': { cells: ['x'] },
      'tbl:meta': { columns: 1 },
      junk: { id: 'junk', meta: { order: 9 } },
    };
    const page = blockMapToSlate(doc);
    expect(page.nodes).toHaveLength(2);
    expect(Object.keys(page.sidecar)).toEqual(['__rowLayout', 'tbl:row:r1', 'tbl:meta', 'junk']);
    expect(slateToBlockMap(page.nodes, page.sidecar)).toEqual(doc);
  });

  it('keeps extra meta and extra block keys', () => {
    const doc = { a: { ...block('a', 'Paragraph', 'paragraph', 0, [t('x')]), meta: { order: 0, depth: 0, align: 'center' }, plugin: 'kept' } };
    const page = blockMapToSlate(doc);
    expect(page.nodes[0]?.meta).toEqual({ align: 'center' });
    expect(slateToBlockMap(page.nodes, page.sidecar)).toEqual(doc);
  });

  it('gives an empty document one empty paragraph', () => {
    const page = blockMapToSlate({});
    expect(page.nodes).toHaveLength(1);
    expect(isBlockElement(page.nodes[0])).toBe(true);
    expect(page.nodes[0]?.blockType).toBe('Paragraph');
  });

  it('round-trips the shape the starter pages are seeded with (backend/internal/seed: elements without props)', () => {
    // pageDoc in backend/internal/seed/docs.go: ids b1.., element ids b1-text, marks bold and code, no props.
    const seeded: BlockMap = {};
    const lines: Array<[string, string, Leaf[]]> = [
      ['Paragraph', 'paragraph', [t('Drift is a workspace where '), t('everything is a file', { bold: true }), t('.')]],
      ['HeadingTwo', 'heading-two', [t('Try this first')]],
      ['BulletedList', 'bulleted-list', [t('Open '), t('Getting started', { bold: true }), t(' in the Pages folder.')]],
      ['Paragraph', 'paragraph', [t('Press '), t('/', { code: true }), t(' in a page.')]],
      ['Blockquote', 'blockquote', [t('Delete this page whenever you like.')]],
    ];
    lines.forEach(([type, element, children], i) => {
      const id = `b${i + 1}`;
      seeded[id] = { id, type, value: [{ id: `${id}-text`, type: element, children }], meta: { order: i, depth: 0 } };
    });
    const page = blockMapToSlate(seeded);
    expect(page.nodes.every((n) => n.value === undefined)).toBe(true);
    expect(slateToBlockMap(page.nodes, page.sidecar)).toEqual(seeded);
  });

  it('round-trips the long essay page the e2e helpers make (e2e/page-helpers essayDoc shape)', () => {
    const doc: BlockMap = {};
    for (let order = 0; order < 186; order++) {
      const heading = order % 3 === 0;
      doc[`b${order}`] = block(`b${order}`, heading ? 'HeadingTwo' : 'Paragraph', heading ? 'heading-two' : 'paragraph', order, [t(`text ${order}`)]);
    }
    const page = blockMapToSlate(doc);
    expect(slateToBlockMap(page.nodes, page.sidecar)).toEqual(doc);
  });
});
