/**
 * @file pageDoc.ts
 * @description A page's stored document as the page opens it, and the keys it writes back besides the blocks
 * (the checks of editor/setup/content parseContent): the JSON the sync engine holds is parsed,
 * and damaged content throws a PageContentError, which the page's error boundary reports (not JSON, not a block map, a key that is
 * not an object, a typed block without an element holding children). A block whose meta has no order is shown after the others
 * rather than hidden. A leading heading that repeats the page's name is taken out (editor/setup/leadingTitle; the editor
 * then saves the shorter document once). Keys that are not blocks (the column layout, table row keys, a leftover without a type)
 * are read into the adapter's sidecar, but only the column layout is written back.
 * Used by: PageEditor, PageSurface, usePageSave, pageDoc.test.
 */
import { PageContentError } from '@frameer/lib/errors';
import { ROW_LAYOUT_KEY } from '@/editor/columns/rowLayout';
import { absorbLeadingTitle } from '@/editor/setup/leadingTitle';
import { isGranularKey } from '@/sync/blockMerge';
import { isStoredBlock, type BlockMap } from './adapter';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Throws for a damaged stored key (the same checks as parseContent); keys that are not blocks pass. */
function checkKey(key: string, value: unknown): void {
  if (isGranularKey(key) || key === ROW_LAYOUT_KEY) return;
  if (typeof value !== 'object' || value === null) throw new PageContentError(`Page content block "${key}" is invalid.`);
  const { type, value: elements } = value as { type?: unknown; value?: unknown };
  // A block with no type is a leftover of an earlier corrupt save: skipped, not refused.
  if (typeof type !== 'string') return;
  if (!Array.isArray(elements) || elements.length === 0) throw new PageContentError(`Page content block "${key}" is missing content data.`);
  if (!isRecord(elements[0]) || !Array.isArray(elements[0].children)) throw new PageContentError(`Page content block "${key}" has invalid structure.`);
}

/** The document with every typed block given a numeric order: a block stored without one comes after the others, in key order. */
function withOrders(doc: BlockMap): BlockMap {
  const orders = Object.values(doc).flatMap((value) => (isStoredBlock(value) ? [value.meta.order] : []));
  let next = orders.length > 0 ? Math.max(...orders) + 1 : 0;
  let out: BlockMap | null = null;
  for (const [key, value] of Object.entries(doc)) {
    if (!isRecord(value) || typeof value.type !== 'string' || isStoredBlock(value) || isGranularKey(key) || key === ROW_LAYOUT_KEY) continue;
    out ??= { ...doc };
    out[key] = { ...value, meta: { depth: 0, ...(isRecord(value.meta) ? value.meta : {}), order: next++ } };
  }
  return out ?? doc;
}

/** The document to open, whether a leading title was taken out of it, and the document as stored. */
export function readPageDoc(stored: string | null, name: string): { doc: BlockMap; absorbed: boolean; stored: BlockMap } {
  if (stored === null || stored === '') return { doc: {}, absorbed: false, stored: {} };
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch {
    throw new PageContentError('Page content is not valid JSON. The data may be corrupted or from an incompatible version.');
  }
  if (!isRecord(parsed)) throw new PageContentError('Page content format is invalid. Expected editor block structure.');
  for (const [key, value] of Object.entries(parsed)) checkKey(key, value);
  const doc = withOrders(parsed);
  const blocks: BlockMap = {};
  const others: BlockMap = {};
  for (const [key, value] of Object.entries(doc)) (isStoredBlock(value) ? blocks : others)[key] = value;
  // The leading-title rule takes the typed stored page; the adapter's blocks keep their value unknown.
  const result = absorbLeadingTitle(blocks as unknown as Parameters<typeof absorbLeadingTitle>[0], name, parsed);
  if (!result.absorbed) return { doc, absorbed: false, stored: parsed };
  return { doc: { ...(result.blocks as unknown as BlockMap), ...others }, absorbed: true, stored: parsed };
}

/** The keys besides the blocks a save writes: the column layout when it holds a block, nothing else. */
export function savedSidecar(sidecar: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const layout = sidecar[ROW_LAYOUT_KEY];
  const blocks = isRecord(layout) && isRecord(layout.blocks) ? layout.blocks : {};
  return Object.keys(blocks).length > 0 ? { [ROW_LAYOUT_KEY]: layout } : {};
}
