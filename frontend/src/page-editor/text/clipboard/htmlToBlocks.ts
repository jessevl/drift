/**
 * @file htmlToBlocks.ts
 * @description HTML from another app (a web page, a document, a mail) as the page's stored blocks, with this element
 * mapping: `P` a paragraph, `H1`-`H3` headings, `BLOCKQUOTE` a quote, `DL` a
 * callout, `UL`/`OL` list items (a to-do list when an item has a checkbox or `[ ]`; nested lists one level deeper), `HR` a divider,
 * `PRE` a code block (its text whole, the language its class names), `IMG` with a web address a picture block (lifted out of the
 * paragraph or link around it first, as Drift does), `TABLE` a table (layout tables paste as their contents), `A` a link, and
 * the marks `B`/`STRONG` bold, `I`/`EM` italic, `U` underline, `S` strikethrough, `CODE` code and `MARK` the highlight's text
 * colour. `data-meta-depth` and `data-meta-align` (Drift's own HTML) are read back. A registered block type may read more elements
 * (its `clipboard.nodeNames`), and is asked first.
 *
 * Text that fits no mapping (loose text beside blocks, an `H4`) becomes a paragraph, so nothing is lost.
 * Used by: clipboard/paste.
 */
import { BLOCK_TYPES, textDef } from '../../blocks';
import { newId } from '../../ids';
import { languageOf } from '@/editor/plugins/code/codeText';
import { MAX_IMAGE_DISPLAY } from '@/editor/plugins/image/imageProps';
import { limitSizes } from '@/editor/plugins/image/limitSizes';
import { liftPictures } from '@/editor/setup/liftPictures';
import { markdownToBlocks } from '@/editor/setup/markdownBlocks';
import { htmlTableToGrid, tableDataToMarkdown } from '@/lib/table/clipboard';

/** A block as the page stores it. */
export interface StoredBlockData {
  id: string;
  type: string;
  meta: { order: number; depth: number; align?: string };
  value: unknown[];
}

interface Leaf {
  text: string;
  [mark: string]: unknown;
}
interface LinkNode {
  id: string;
  type: 'link';
  props: Record<string, unknown>;
  children: Inline[];
}
type Inline = Leaf | LinkNode;
type Item = Inline | { block: StoredBlockData };

const HEADINGS: Record<string, string> = { H1: 'HeadingOne', H2: 'HeadingTwo', H3: 'HeadingThree' };
const TEXT_BLOCKS: Record<string, string> = { P: 'Paragraph', ...HEADINGS, BLOCKQUOTE: 'Blockquote', DL: 'Callout' };
const SKIPPED = new Set(['STYLE', 'SCRIPT', 'TITLE', 'META', 'LINK', 'TEMPLATE', 'NOSCRIPT', 'HEAD']);
const ALIGNS = new Set(['left', 'center', 'right']);

const isBlockItem = (item: Item): item is { block: StoredBlockData } => 'block' in item;
const isLeaf = (node: Inline): node is Leaf => 'text' in node;

/** A mark an element gives the text inside it (Yoopta's marks parser), or null. */
function markOf(el: HTMLElement): [string, unknown] | null {
  switch (el.nodeName) {
    case 'B':
    case 'STRONG':
      // Google Docs wraps a whole copy in `<b style="font-weight:normal">`.
      return /^(normal|[1-4]00)$/.test(el.style.fontWeight) ? null : ['bold', true];
    case 'I':
    case 'EM':
      return ['italic', true];
    case 'U':
      return ['underline', true];
    case 'S':
      return ['strike', true];
    case 'CODE':
      return ['code', true];
    case 'MARK':
      return el.style.color ? ['highlight', { color: el.style.color }] : null;
    default:
      return null;
  }
}

function withMark(nodes: Inline[], mark: string, value: unknown): Inline[] {
  return nodes.map((node) => (isLeaf(node) ? { ...node, [mark]: value } : { ...node, children: withMark(node.children, mark, value) }));
}

/** The inline content of items: a nested block gives its text (blocks inside a block run on, a line apart). */
function inlinesOf(items: Item[]): Inline[] {
  const out: Inline[] = [];
  let afterBlock = false;
  for (const item of items) {
    if (isBlockItem(item)) {
      const element = item.block.value[0] as { children?: Inline[]; props?: { nodeType?: string } } | undefined;
      if (!element?.children || element.props?.nodeType === 'void') continue;
      if (out.length > 0) out.push({ text: '\n' });
      out.push(...element.children);
      afterBlock = true;
      continue;
    }
    if (afterBlock && isLeaf(item) && item.text.trim() === '') continue;
    out.push(item);
  }
  return out;
}

/** The block's text without the spaces and line breaks around it (the HTML's own layout). */
function trimmed(children: Inline[]): Inline[] {
  const out = children.filter((node) => !isLeaf(node) || node.text !== '');
  const first = out[0];
  if (first && isLeaf(first)) out[0] = { ...first, text: first.text.replace(/^\s+/, '') };
  const last = out[out.length - 1];
  if (last && isLeaf(last)) out[out.length - 1] = { ...last, text: last.text.replace(/\s+$/, '') };
  const kept = out.filter((node) => !isLeaf(node) || node.text !== '');
  return kept.length > 0 ? kept : [{ text: '' }];
}

function metaOf(el: HTMLElement | null, depth = 0): StoredBlockData['meta'] {
  const own = Number.parseInt(el?.getAttribute('data-meta-depth') ?? '', 10);
  const align = el?.getAttribute('data-meta-align') ?? '';
  const meta: StoredBlockData['meta'] = { order: 0, depth: Math.min(6, Math.max(0, (Number.isNaN(own) ? 0 : own) + depth)) };
  if (ALIGNS.has(align)) meta.align = align;
  return meta;
}

/** A block of a text type holding `children`, with the type's fresh props and any `extra` ones. */
export function textBlock(type: string, children: Inline[], meta: StoredBlockData['meta'], extra: Record<string, unknown> = {}): StoredBlockData {
  const def = textDef(type);
  return { id: newId(), type, meta, value: [{ id: newId(), type: def?.element ?? 'paragraph', children, props: { ...(def?.defaultProps() ?? { nodeType: 'block' }), ...extra } }] };
}

function voidBlock(type: string, elementType: string, props: Record<string, unknown>, meta: StoredBlockData['meta']): StoredBlockData {
  return { id: newId(), type, meta, value: [{ id: newId(), type: elementType, children: [{ text: '' }], props: { nodeType: 'void', ...props } }] };
}

/** Yoopta's list parser: each item a block, a to-do list when any item has a checkbox or `[ ]`, nested lists a level deeper. */
function listBlocks(list: HTMLElement, depth: number): StoredBlockData[] {
  const items = Array.from(list.children).filter((child): child is HTMLElement => child.nodeName === 'LI');
  const todo = items.some((li) => li.querySelector('input[type="checkbox"]') !== null || /\[\s*[xX\s]?\s*\]/.test(li.textContent ?? ''));
  const type = todo ? 'TodoList' : list.nodeName === 'OL' ? 'NumberedList' : 'BulletedList';
  const out: StoredBlockData[] = [];
  for (const li of items) {
    const own = Array.from(li.childNodes).filter((child) => child.nodeName !== 'UL' && child.nodeName !== 'OL');
    let children = trimmed(inlinesOf(own.flatMap(walk)));
    let extra: Record<string, unknown> = {};
    if (todo) {
      const box = li.querySelector<HTMLInputElement>('input[type="checkbox"]');
      extra = { checked: box ? box.checked : /\[\s*[xX]\s*\]/.test(li.textContent ?? '') };
      let stripped = false;
      children = trimmed(
        children.map((node) => {
          if (stripped || !isLeaf(node) || !/\[\s*[xX\s]?\s*\]/.test(node.text)) return node;
          stripped = true;
          return { ...node, text: node.text.replace(/\[\s*[xX\s]?\s*\]/, '') };
        }),
      );
    }
    children = children.map((node) => (isLeaf(node) ? { ...node, text: node.text.replace(/\u00a0/g, ' ') } : node));
    out.push(textBlock(type, children, metaOf(list, depth), extra));
    for (const nested of Array.from(li.children)) {
      if (nested.nodeName === 'UL' || nested.nodeName === 'OL') out.push(...listBlocks(nested as HTMLElement, depth + 1));
    }
  }
  return out;
}

/** A picture with a web or app address, as the image plugin reads an `<img>` (sizes from its attributes, kept within the page). */
function imageBlock(img: HTMLElement): StoredBlockData | null {
  const src = img.getAttribute('src') ?? '';
  if (!/^(?:https?:\/\/|\/)/i.test(src)) return null;
  const sizes = limitSizes({ width: Number.parseInt(img.getAttribute('width') ?? '650', 10) || 650, height: Number.parseInt(img.getAttribute('height') ?? '500', 10) || 500 }, MAX_IMAGE_DISPLAY);
  return voidBlock('Image', 'image', { src, alt: img.getAttribute('alt') ?? '', srcSet: img.getAttribute('srcset') ?? '', fit: 'contain', sizes }, metaOf(img));
}

/** A data table as the table block (through its Markdown form, which the Markdown paste turns into Drift's table). */
function tableBlocks(table: HTMLTableElement): StoredBlockData[] | null {
  if (table.getAttribute('role') === 'presentation' || table.querySelector('table')) return null;
  const grid = htmlTableToGrid(table);
  if (!grid.cells[0]?.length) return null;
  const header = grid.hasHeaderRow === true && grid.cells.length > 1;
  return markdownToBlocks(tableDataToMarkdown({ ...grid, hasHeaderRow: true })).map((block) => ({ ...block, value: header ? block.value : withoutHeader(block.value), meta: { order: 0, depth: 0 } }));
}

/** The Markdown table always has a header row; a pasted table without one (as the table plugin reads it) has none. */
function withoutHeader(value: unknown[]): unknown[] {
  return value.map((table) => {
    const t = table as { props?: Record<string, unknown>; children?: Array<{ children?: Array<{ props?: Record<string, unknown> }> }> };
    return { ...t, props: { ...t.props, headerRow: false }, children: t.children?.map((row) => ({ ...row, children: row.children?.map((cell) => ({ ...cell, props: { ...cell.props, asHeader: false } })) })) };
  });
}

/** A registered block type that reads this element itself (its `clipboard.parse`), if any gives a value. */
function registeredBlock(el: HTMLElement): StoredBlockData | null {
  for (const def of BLOCK_TYPES) {
    if (!def.clipboard?.nodeNames?.includes(el.nodeName)) continue;
    const value = def.clipboard.parse?.(el);
    if (value) return { id: newId(), type: def.type, meta: metaOf(el), value };
  }
  return null;
}

function walk(node: ChildNode): Item[] {
  if (node.nodeType === Node.TEXT_NODE) return [{ text: (node.textContent ?? '').replace(/[\t\n\r\f\v]+/g, ' ') }];
  if (!(node instanceof HTMLElement) || SKIPPED.has(node.nodeName)) return [];
  const el = node;
  if (el.nodeName === 'BR') return [{ text: '\n' }];
  const registered = registeredBlock(el);
  if (registered) return [{ block: registered }];
  const textType = TEXT_BLOCKS[el.nodeName];
  if (textType) {
    const extra = textType === 'Callout' ? { theme: el.getAttribute('data-theme') || 'default' } : {};
    return [{ block: textBlock(textType, trimmed(inlinesOf(Array.from(el.childNodes).flatMap(walk))), metaOf(el), extra) }];
  }
  switch (el.nodeName) {
    case 'UL':
    case 'OL':
      return listBlocks(el, 0).map((block) => ({ block }));
    case 'HR':
      return [{ block: voidBlock('Divider', 'divider', { theme: el.getAttribute('data-meta-theme') || 'solid', color: el.getAttribute('data-meta-color') || '#EFEFEE' }, metaOf(el)) }];
    case 'PRE':
      return [{ block: textBlock('Code', [{ text: (el.textContent ?? '').replace(/\n$/, '') }], metaOf(el), { language: languageOf(el) }) }];
    case 'IMG': {
      const image = imageBlock(el);
      return image ? [{ block: image }] : [];
    }
    case 'TABLE': {
      const tables = el instanceof HTMLTableElement ? tableBlocks(el) : null;
      if (tables) return tables.map((block) => ({ block }));
      break;
    }
    case 'A': {
      const children = inlinesOf(Array.from(el.childNodes).flatMap(walk)).filter(isLeaf);
      const href = el.getAttribute('href') ?? '';
      if (href === '' || children.length === 0) return children;
      const props = { url: href, target: el.getAttribute('target') || '_self', rel: el.getAttribute('rel') || 'noopener noreferrer', title: el.textContent ?? '', nodeType: 'inline' };
      return [{ id: newId(), type: 'link', props, children }];
    }
    default:
      break;
  }
  const inner = Array.from(el.childNodes).flatMap(walk);
  const mark = markOf(el);
  if (!mark) return inner;
  return inner.map((item) => (isBlockItem(item) ? item : withMark([item], mark[0], mark[1])[0] ?? item));
}

/** The stored blocks for pasted HTML, in order from 0; text beside the blocks becomes paragraphs. Empty when it holds no text or picture. */
export function htmlToBlocks(html: string): StoredBlockData[] {
  const body = new DOMParser().parseFromString(html, 'text/html').body;
  liftPictures(body);
  const blocks: StoredBlockData[] = [];
  let loose: Inline[] = [];
  const flush = () => {
    const text = loose.map((node) => (isLeaf(node) ? node.text : 'link')).join('');
    if (text.trim() !== '') {
      // Lines of loose text (`<br>` between them) stay one paragraph, as a line break inside it.
      blocks.push(textBlock('Paragraph', trimmed(loose), { order: 0, depth: 0 }));
    }
    loose = [];
  };
  for (const item of Array.from(body.childNodes).flatMap(walk)) {
    if (isBlockItem(item)) {
      flush();
      blocks.push(item.block);
    } else loose.push(item);
  }
  flush();
  return blocks.map((block, order) => ({ ...block, meta: { ...block.meta, order } }));
}
