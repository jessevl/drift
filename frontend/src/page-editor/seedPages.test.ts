/**
 * @file seedPages.test.ts
 * @description Every page the demo user is seeded with and every page of the importer's test fixture (backend/internal/importer/
 * testdata, as the importer stores them; exported to testdata/seedPages.json from an e2e backend) goes through the
 * page unchanged (an empty one as one empty paragraph): its block types are text or void as the registry says, the document reads back equal to what was
 * stored (orders with gaps kept; a legacy Pdf block as the embed it opens as, blocks/legacy), and an edit in one block makes the sync
 * engine's diff hold that block alone.
 */
import { describe, expect, it } from 'vitest';
import { createEditor, Transforms } from 'slate';
import { extractChangedBlocks } from '@/sync/blockDiff';
import { blockMapToSlate, isStoredBlock, slateToBlockMap, type BlockMap } from './adapter';
import { textDef } from './blocks';
import { isBlockElement } from './types';
import { withBlocks } from './withBlocks';
import seed from './testdata/seedPages.json';
import { legacyPdfAsEmbed } from '@/editor/setup/content';

const stored = seed as Array<{ source: 'demo' | 'import'; name: string; doc: BlockMap }>;

/** A page as this editor writes it back: a legacy Pdf block as an embed (the one block that changes, and only once edited). */
function upgraded(doc: BlockMap): BlockMap {
  // The PDF rule takes the typed stored block; the adapter's blocks keep their value unknown.
  return Object.fromEntries(Object.entries(doc).map(([key, block]) => [key, isStoredBlock(block) ? legacyPdfAsEmbed(block as unknown as Parameters<typeof legacyPdfAsEmbed>[0]) : block]));
}
const pages = stored.map((page) => ({ ...page, doc: upgraded(page.doc) }));

describe('the seeded demo and imported pages', () => {
  it('cover the block types the seeds hold', () => {
    const types = new Set(stored.flatMap(({ doc }) => Object.values(doc).flatMap((block) => (isStoredBlock(block) ? [block.type] : []))));
    expect([...types].sort()).toEqual(['Blockquote', 'BulletedList', 'HeadingOne', 'HeadingTwo', 'Image', 'InternalLink', 'ItemEmbed', 'Paragraph', 'Pdf']);
  });

  it.each(pages.map((page) => [`${page.source}: ${page.name}`, page] as const))('%s reads back unchanged', (_label, { doc }) => {
    const page = blockMapToSlate(doc);
    for (const node of page.nodes) {
      const stored = doc[node.blockId];
      if (!isStoredBlock(stored)) continue;
      // A registered text type is edited; everything else (pictures, links, embeds, a legacy PDF) is kept as it is.
      if (!textDef(node.blockType)) expect(node.value).toBe(stored.value);
    }
    // An empty document (the importer's page whose content was broken) opens as one empty paragraph.
    if (Object.keys(doc).length === 0) expect(page.nodes.map((n) => n.blockType)).toEqual(['Paragraph']);
    else expect(slateToBlockMap(page.nodes, page.sidecar, doc)).toEqual(doc);
  });

  it.each(pages.filter((page) => Object.keys(page.doc).length > 1).map((page) => [`${page.source}: ${page.name}`, page] as const))('%s: an edit in one block changes that block alone', (_label, { doc }) => {
    const page = blockMapToSlate(doc);
    const editor = withBlocks(createEditor());
    editor.children = page.nodes;
    const index = editor.children.findIndex((node) => isBlockElement(node) && node.value === undefined);
    if (index < 0) return;
    Transforms.insertText(editor, '!', { at: { path: [index, 0, 0], offset: 0 } });
    const after = slateToBlockMap(editor.children, page.sidecar, doc);
    const changes = extractChangedBlocks(JSON.stringify(doc), JSON.stringify(after));
    const edited = editor.children[index];
    expect(Object.keys(changes.blocks)).toEqual([isBlockElement(edited) ? edited.blockId : '']);
    expect(changes.deleted).toEqual([]);
    expect(changes.orderOnlyChanges).toEqual({});
  });
});
