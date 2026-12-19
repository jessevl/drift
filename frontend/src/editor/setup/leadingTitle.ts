/**
 * @file leadingTitle.ts
 * @description The page shows its name as the one title, so a document that still starts with a heading repeating that name (written when pages carried their own H1) is absorbed: the heading is taken out of the block map once, and the editor saves the shorter document. A heading that differs from the name, or that sits in a column, stays.
 *
 * Used by: page-editor/pageDoc (the document a page opens with and the documents other devices send).
 */
import { ROW_LAYOUT_KEY } from '@/editor/columns/rowLayout';
import type { StoredBlock, StoredPage } from '@/editor/stored';

function textOf(node: unknown): string {
  if (typeof node !== 'object' || node === null) return '';
  const { text, children } = node as { text?: unknown; children?: unknown };
  if (typeof text === 'string') return text;
  return Array.isArray(children) ? children.map(textOf).join('') : '';
}

/** Names compare without case and with runs of whitespace collapsed. */
function normalized(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

/** The ids of blocks that sit in a column, from the stored document (the layout is not a block, so `parseContent` drops it). */
function columnBlockIds(stored: unknown): ReadonlySet<string> {
  let parsed: unknown = stored;
  if (typeof stored === 'string') {
    try {
      parsed = JSON.parse(stored);
    } catch {
      return new Set();
    }
  }
  const layout = (parsed as Record<string, { blocks?: Record<string, unknown> } | undefined> | null)?.[ROW_LAYOUT_KEY];
  return new Set(Object.keys(layout?.blocks ?? {}));
}

/**
 * The block map without a leading H1 equal to `name` (the page's name without its extension), blocks renumbered, and whether one was taken out.
 * A page that held only that heading comes back with no blocks, so the caller gives it its one empty paragraph.
 */
export function absorbLeadingTitle(blocks: StoredPage, name: string, stored?: unknown): { blocks: StoredPage; absorbed: boolean } {
  const wanted = normalized(name);
  if (!wanted) return { blocks, absorbed: false };
  const ordered = Object.values(blocks).sort((a, b) => a.meta.order - b.meta.order);
  const first: StoredBlock | undefined = ordered[0];
  if (!first || first.type !== 'HeadingOne' || normalized(textOf(first.value[0])) !== wanted) return { blocks, absorbed: false };
  if (columnBlockIds(stored).has(first.id)) return { blocks, absorbed: false };
  const rest: StoredPage = {};
  ordered.slice(1).forEach((block, index) => {
    rest[block.id] = { ...block, meta: { ...block.meta, order: index } };
  });
  return { blocks: rest, absorbed: true };
}
