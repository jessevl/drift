/**
 * @file driftClipboard.ts
 * @description The clipboard format of Drift's pages, which follows Yoopta's so that blocks copied from any editor built on it paste here:
 * `text/html` is Yoopta's (`<body id="yoopta-clipboard" data-yoopta-json="{version, editorId, blocks}">` around each block's HTML,
 * written as Yoopta's plugins write it), and `text/plain` is each block's text, a blank line between blocks (Drift's block copy).
 * Reading takes the blocks from the JSON with fresh ids for every block and element (Yoopta's paste does the same).
 * Used by: clipboard/copy, clipboard/paste.
 */
import { blockDef } from '../../blocks';
import { newId } from '../../ids';
import type { StoredBlockData } from './htmlToBlocks';
import { tableDataToHTML, tableToClipboardData, gridToTSV, type TableLike } from '@/lib/table/clipboard';

const escapeText = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = (text: string) => escapeText(text).replace(/"/g, '&quot;');
/** The escaping of Drift's own code and toggle serializers (`&` and `<`). */
const escapeMarkup = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The inline styles Yoopta's serializers put in the clipboard's HTML, so a copy looks the same in another app (a mail, a document).
 * They style HTML handed to other apps, not Drift's screens, so they are written as Yoopta writes them.
 */
const YOOPTA_STYLE = {
  code: 'background-color: rgb(242 242 242); border-radius: .25rem; font-size: 75%; padding: 3px 6px;',
  link: 'color: rgb(0 122 255);\n                cursor: pointer;\n                position: relative;\n                text-decoration-line: underline;\n                text-underline-offset: 4px;',
  blockquote: 'border-left: 3px solid; color: #292929; padding: 2px 14px; margin-top: 8px;',
  callout: 'padding: .5rem .5rem .5rem 1rem; margin-top: .5rem; border-radius: .375rem;',
  divider: 'background-color: #8383e0; height: 1.2px',
};

/** A callout's colours by theme, as Yoopta's Callout plugin writes them. */
const CALLOUT_THEMES: Record<string, { color: string; borderLeft: string; backgroundColor: string }> = {
  default: { color: '#374151', borderLeft: '4px solid #9ca3af', backgroundColor: '#f3f4f6' },
  info: { color: '#1e3a5f', borderLeft: '4px solid #3b82f6', backgroundColor: '#eff6ff' },
  success: { color: '#14532d', borderLeft: '4px solid #22c55e', backgroundColor: '#f0fdf4' },
  warning: { color: '#713f12', borderLeft: '4px solid #eab308', backgroundColor: '#fefce8' },
  error: { color: '#7f1d1d', borderLeft: '4px solid #ef4444', backgroundColor: '#fef2f2' },
};

interface ElementLike {
  type?: unknown;
  props?: Record<string, unknown>;
  children?: unknown[];
}

/** The HTML of a text leaf: its marks as Yoopta's serializer (serializeTextNodes) wraps them, bold innermost, with its inline styles. */
function leafHtml(leaf: Record<string, unknown>, text: string): string {
  let html = escapeText(text).replace(/\n/g, '<br>');
  if (leaf.bold) html = `<strong style="font-weight: bolder;">${html}</strong>`;
  if (leaf.italic) html = `<i>${html}</i>`;
  if (leaf.strike) html = `<s>${html}</s>`;
  if (leaf.underline) html = `<u>${html}</u>`;
  if (leaf.code) html = `<code style="${YOOPTA_STYLE.code}">${html}</code>`;
  const highlight = isRecord(leaf.highlight) ? leaf.highlight : null;
  if (highlight) html = `<mark style="color: ${escapeAttr(String(highlight.color ?? 'undefined'))}; background-color: ${escapeAttr(String(highlight.backgroundColor || 'transparent'))};">${html}</mark>`;
  return html;
}

/**
 * The HTML of inline content in the form of Yoopta's serializeTextNodes: marks and links with Yoopta's inline
 * styles. Two deliberate differences: the text is escaped (Yoopta writes it raw, so `<b>` typed in a line came out as markup) and
 * a line break is a `<br>` (Yoopta leaves the newline, which other apps show as a space).
 */
export function inlineHtml(children: readonly unknown[] = []): string {
  return children
    .map((node) => {
      if (!isRecord(node)) return '';
      if (typeof node.text === 'string') return leafHtml(node, node.text);
      const element = node as ElementLike;
      if (element.type === 'link') {
        const props = element.props ?? {};
        return `<a href="${escapeAttr(String(props.url ?? ''))}" target="${escapeAttr(String(props.target ?? '_self'))}" rel="${escapeAttr(String(props.rel ?? 'noopener noreferrer'))}" style="${YOOPTA_STYLE.link}">${inlineHtml(element.children)}</a>`;
      }
      return inlineHtml(element.children);
    })
    .join('');
}

/** The text of a node and everything under it. */
export function textOf(node: unknown): string {
  if (!isRecord(node)) return '';
  if (typeof node.text === 'string') return node.text;
  return Array.isArray(node.children) ? node.children.map(textOf).join('') : '';
}

const TEXT_TAGS: Record<string, string> = { Paragraph: 'p', HeadingOne: 'h1', HeadingTwo: 'h2', HeadingThree: 'h3', Blockquote: 'blockquote', BulletedList: 'ul', NumberedList: 'ol', TodoList: 'ul' };

/** One block's HTML in a copy ('' for types that write none: embeds, links to items). */
export function blockHtml(block: StoredBlockData): string {
  const element = (block.value[0] ?? {}) as ElementLike;
  const depth = block.meta.depth;
  const align = block.meta.align ?? 'left';
  const own = blockDef(block.type)?.clipboard?.serialize;
  if (own) return own(block.value, { depth, align: block.meta.align });
  const attrs = `data-meta-align="${align}" data-meta-depth="${depth}" style="margin-left: ${20 * depth}px; text-align: ${align}"`;
  const inner = inlineHtml(element.children);
  switch (block.type) {
    case 'BulletedList':
    case 'NumberedList':
      return `<${TEXT_TAGS[block.type]} ${attrs}><li>${inner}</li></${TEXT_TAGS[block.type]}>`;
    case 'TodoList':
      return `<ul ${attrs}><li>[${element.props?.checked ? 'x' : ' '}] ${inner}</li></ul>`;
    case 'Blockquote':
      return `<blockquote data-meta-align="${align}" data-meta-depth="${depth}" style="margin-left: ${20 * depth}px; text-align: ${align}; ${YOOPTA_STYLE.blockquote}">${inner}</blockquote>`;
    case 'Callout': {
      const theme = String(element.props?.theme || 'default');
      const colours = CALLOUT_THEMES[theme] ?? CALLOUT_THEMES.default;
      return `<dl data-theme="${escapeAttr(theme)}" data-meta-align="${align}" data-meta-depth="${depth}" style="margin-left: ${20 * depth}px; text-align: ${align}; ${YOOPTA_STYLE.callout} color: ${colours?.color}; border-left: ${colours?.borderLeft}; background-color: ${colours?.backgroundColor}">${inner}</dl>`;
    }
    case 'Divider':
      return `<hr data-meta-theme="${escapeAttr(String(element.props?.theme ?? 'solid'))}" data-meta-color="${escapeAttr(String(element.props?.color ?? '#EFEFEE'))}" style="${YOOPTA_STYLE.divider}" />`;
    case 'Code':
      return `<pre><code>${escapeMarkup(textOf(element))}</code></pre>`;
    case 'Toggle':
      return `<details open><summary>${escapeMarkup(textOf(element))}</summary></details>`;
    case 'Image': {
      // Yoopta's image serializer, whitespace and all; a size or fit it lacks is written as JavaScript prints it.
      const sizes = isRecord(element.props?.sizes) ? element.props.sizes : {};
      const imageAlign = block.meta.align ?? 'center';
      const justify = imageAlign === 'left' ? 'flex-start' : imageAlign === 'right' ? 'flex-end' : 'center';
      const prop = (value: unknown) => escapeAttr(String(value));
      return `<div style="margin-left: ${depth * 20}px; display: flex; width: 100%; justify-content: ${justify};">
          <img data-meta-align="${imageAlign}" data-meta-depth="${depth}" src="${prop(element.props?.src)}" alt="${prop(element.props?.alt)}" width="${prop(sizes.width)}" height="${prop(sizes.height)}" objectFit="${prop(element.props?.fit)}"/>
        </div>`;
    }
    case 'AdvancedTable':
      return tableDataToHTML(tableToClipboardData(element as TableLike), { includeHeader: true });
    default: {
      const tag = TEXT_TAGS[block.type];
      return tag ? `<${tag} ${attrs}>${inner}</${tag}>` : '';
    }
  }
}

/** One block's plain text: what a to-do or a table reads as in other apps. */
function blockText(block: StoredBlockData): string {
  const element = (block.value[0] ?? {}) as ElementLike;
  if (block.type === 'AdvancedTable') return gridToTSV(tableToClipboardData(element as TableLike).cells.map((row) => row.map((cell) => cell.text)));
  if (block.type === 'TodoList') return `[${element.props?.checked ? 'x' : ' '}] ${textOf(element)}`.trim();
  return textOf(element).trim();
}

/** The clipboard's `text/html` and `text/plain` for blocks (orders 0, 1, 2...). */
export function writeBlocks(blocks: readonly StoredBlockData[]): { html: string; text: string } {
  const json = JSON.stringify({ version: 1, editorId: 'drift-page', blocks: blocks.map((block) => ({ ...block, id: newId() })) });
  const html = `<body id="yoopta-clipboard" data-editor-id="drift-page" data-yoopta-json="${escapeAttr(json)}">${blocks.map(blockHtml).join('')}</body>`;
  const text = blocks.map(blockText).filter((line) => line !== '').join('\n\n');
  return { html, text };
}

/** A copy of an element tree with a fresh id on every element (Yoopta's paste re-ids elements the same way). */
export function freshIds(node: unknown): unknown {
  if (!isRecord(node) || typeof node.text === 'string') return node;
  const out: Record<string, unknown> = { ...node };
  if ('id' in node) out.id = newId();
  if (Array.isArray(node.children)) out.children = node.children.map(freshIds);
  return out;
}

/** The blocks of Drift's clipboard HTML, with fresh ids, in order from 0; null when the HTML is not Drift's. */
export function readBlocks(html: string): StoredBlockData[] | null {
  if (!html.includes('yoopta-clipboard')) return null;
  const json = new DOMParser().parseFromString(html, 'text/html').getElementById('yoopta-clipboard')?.getAttribute('data-yoopta-json');
  if (!json) return null;
  try {
    const parsed: unknown = JSON.parse(json);
    if (!isRecord(parsed) || typeof parsed.version !== 'number' || !Array.isArray(parsed.blocks)) return null;
    const blocks = parsed.blocks.filter(
      (b): b is StoredBlockData => isRecord(b) && typeof b.type === 'string' && Array.isArray(b.value) && isRecord(b.meta) && typeof b.meta.order === 'number' && typeof b.meta.depth === 'number',
    );
    return blocks
      .sort((a, b) => a.meta.order - b.meta.order)
      .map((block, order) => ({ ...block, id: newId(), value: block.value.map(freshIds), meta: { ...block.meta, order } }));
  } catch {
    return null;
  }
}
