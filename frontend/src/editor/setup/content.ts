/**
 * @file content.ts
 * @description Reading a page's document: parses the stored JSON into the page's block map, and says what is wrong with a damaged one.
 * Based on planneer@a73f6b2:frontend/src/components/pages/PageEditor.tsx (parseContent, DEFAULT_YOOPTA_CONTENT)
 * Used by: SnapshotView, page-editor (blocks/legacy).
 */
import { PageContentError } from '@frameer/lib/errors';
import { isGranularKey } from '@/sync/blockMerge';
import { ROW_LAYOUT_KEY } from '@/editor/columns/rowLayout';
import type { StoredBlock, StoredPage } from '@/editor/stored';

/** What a new page holds: one empty paragraph. */
export const DEFAULT_CONTENT: StoredPage = {
  'block-1': {
    id: 'block-1',
    type: 'Paragraph',
    meta: { order: 0, depth: 0 },
    value: [{ id: 'element-1', type: 'paragraph', children: [{ text: '' }], props: { nodeType: 'block' } }],
  },
};

/**
 * A PDF block from before PDFs became embeds, as an embed block holding the same inline file (`itemId` empty, `src`
 * kept). Done when a document is read, so old pages keep working without a data migration; the next save stores the new shape.
 */
export function legacyPdfAsEmbed(block: StoredBlock): StoredBlock {
  if (block.type !== 'Pdf') return block;
  const value = (block.value as Array<{ id?: string; props?: Record<string, unknown> }>).map((element) => {
    const { src, url, name, size } = element.props ?? {};
    return {
      ...element,
      type: 'item-embed',
      props: { nodeType: 'void', itemId: '', display: 'preview', src: typeof src === 'string' ? src : url, name, size },
    };
  });
  return { ...block, type: 'ItemEmbed', value: value as unknown as StoredBlock['value'] };
}

/**
 * Parses a stored document (the JSON string, or the parsed object) into the page's block map.
 * Throws a `PageContentError` for content that is not a block map; the editor shows it instead of crashing.
 */
export function parseContent(content: unknown): StoredPage {
  if (content === null || content === undefined || content === '') return DEFAULT_CONTENT;

  let parsed: unknown = content;
  if (typeof content === 'string') {
    try {
      parsed = JSON.parse(content);
    } catch {
      throw new PageContentError('Page content is not valid JSON. The data may be corrupted or from an incompatible version.');
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new PageContentError('Page content format is invalid. Expected editor block structure.');
  }

  const entries = Object.entries(parsed);
  if (entries.length === 0) return DEFAULT_CONTENT;

  const blocks: StoredPage = {};
  for (const [key, block] of entries) {
    // Table rows are stored as granular keys next to their table, and the column layout is metadata, not a block.
    if (isGranularKey(key) || key === ROW_LAYOUT_KEY) continue;

    if (!block || typeof block !== 'object') throw new PageContentError(`Page content block "${key}" is invalid.`);
    const candidate = block as { type?: unknown; value?: unknown };
    // A block with no type is a leftover of an earlier corrupt save; skip it rather than crash.
    if (typeof candidate.type !== 'string') continue;
    if (!Array.isArray(candidate.value) || candidate.value.length === 0) throw new PageContentError(`Page content block "${key}" is missing content data.`);
    const first = candidate.value[0] as { children?: unknown } | undefined;
    if (!first || !Array.isArray(first.children)) throw new PageContentError(`Page content block "${key}" has invalid structure.`);
    blocks[key] = legacyPdfAsEmbed(block as StoredBlock);
  }
  return Object.keys(blocks).length === 0 ? DEFAULT_CONTENT : blocks;
}
