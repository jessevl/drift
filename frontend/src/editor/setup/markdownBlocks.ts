/**
 * @file markdownBlocks.ts
 * @description Turns Markdown text into the page's blocks: headings, paragraphs with bold/italic/strike/code marks and links, bullet/numbered/to-do lists (nested), quotes, code fences, tables, dividers and pictures (a paragraph that is only `![alt](address)`). Used when Markdown is pasted into a page. A code fence becomes one code block (the language after the fence is kept as its label).
 * Used by: page-editor's paste (text/clipboard).
 */
import { Lexer, type Token, type Tokens } from 'marked';
import { newId } from '@/page-editor/ids';

/** A block as the page stores it. */
export interface MarkdownBlock {
  id: string;
  type: string;
  meta: { order: number; depth: number };
  value: unknown[];
}

interface Leaf {
  text: string;
  [mark: string]: unknown;
}
type Inline = Leaf | { id: string; type: 'link'; props: Record<string, unknown>; children: Inline[] };

const HEADING_TYPES = ['HeadingOne', 'HeadingTwo', 'HeadingThree'] as const;
const ELEMENT_OF: Record<string, string> = {
  Paragraph: 'paragraph',
  HeadingOne: 'heading-one',
  HeadingTwo: 'heading-two',
  HeadingThree: 'heading-three',
  BulletedList: 'bulleted-list',
  NumberedList: 'numbered-list',
  TodoList: 'todo-list',
  Blockquote: 'blockquote',
};

/** Marks and links, as Slate children; every inline element sits between text leaves. */
function inlines(tokens: Token[] | undefined, marks: Record<string, true> = {}): Inline[] {
  const out: Inline[] = [];
  for (const token of tokens ?? []) {
    switch (token.type) {
      case 'strong':
        out.push(...inlines((token as Tokens.Strong).tokens, { ...marks, bold: true }));
        break;
      case 'em':
        out.push(...inlines((token as Tokens.Em).tokens, { ...marks, italic: true }));
        break;
      case 'del':
        out.push(...inlines((token as Tokens.Del).tokens, { ...marks, strike: true }));
        break;
      case 'codespan':
        out.push({ text: (token as Tokens.Codespan).text, ...marks, code: true });
        break;
      case 'br':
        out.push({ text: '\n', ...marks });
        break;
      case 'link': {
        const link = token as Tokens.Link;
        out.push({
          id: newId(),
          type: 'link',
          props: { url: link.href, target: '_self', rel: 'noopener noreferrer', title: link.title ?? '', nodeType: 'inline' },
          children: inlines(link.tokens, marks),
        });
        break;
      }
      case 'image':
        out.push({ text: (token as Tokens.Image).text, ...marks });
        break;
      case 'text': {
        const text = token as Tokens.Text;
        if (text.tokens && text.tokens.length > 0) out.push(...inlines(text.tokens, marks));
        else out.push({ text: text.text, ...marks });
        break;
      }
      default: {
        const raw = (token as { text?: string; raw: string }).text ?? token.raw;
        out.push({ text: raw, ...marks });
      }
    }
  }
  return withTextAround(out);
}

/** Slate wants a text leaf before, between and after inline elements. */
function withTextAround(children: Inline[]): Inline[] {
  const result: Inline[] = [];
  children.forEach((child) => {
    const isText = 'text' in child;
    const previous = result[result.length - 1];
    if (!isText && (!previous || !('text' in previous))) result.push({ text: '' });
    result.push(child);
  });
  const last = result[result.length - 1];
  if (!last || !('text' in last)) result.push({ text: '' });
  return result;
}

/** One block holding one element with these children. */
function block(type: string, children: Inline[], depth: number, order: number, props: Record<string, unknown> = {}): MarkdownBlock {
  const id = newId();
  return {
    id,
    type,
    meta: { order, depth },
    value: [{ id: newId(), type: ELEMENT_OF[type], children, props: { nodeType: 'block', ...props } }],
  };
}

function tableBlock(token: Tokens.Table, order: number): MarkdownBlock {
  const cell = (cellToken: Tokens.TableCell, header: boolean) => ({
    id: newId(),
    type: 'table-data-cell',
    props: { width: 180, asHeader: header, backgroundColor: null },
    children: inlines(cellToken.tokens),
  });
  const row = (cells: Tokens.TableCell[], header: boolean) => ({
    id: newId(),
    type: 'table-row',
    props: { backgroundColor: null },
    children: cells.map((c) => cell(c, header)),
  });
  return {
    id: newId(),
    type: 'AdvancedTable',
    meta: { order, depth: 0 },
    value: [
      {
        id: newId(),
        type: 'table',
        props: { headerRow: true, headerColumn: false, alternatingRows: true, columnBackgroundColors: {}, columnAlignments: {} },
        children: [row(token.header, true), ...token.rows.map((r) => row(r, false))],
      },
    ],
  };
}

interface Walk {
  blocks: MarkdownBlock[];
}

/** The pictures of a paragraph that holds nothing else (spaces and line breaks aside), when each has a web or app address; else null. */
function onlyImages(tokens: Token[] | undefined): Tokens.Image[] | null {
  const own = (tokens ?? []).filter((t) => !(t.type === 'br' || (t.type === 'text' && t.raw.trim() === '')));
  if (own.length === 0 || !own.every((t) => t.type === 'image' && /^(?:https?:\/\/|\/)/i.test((t as Tokens.Image).href))) return null;
  return own as Tokens.Image[];
}

/** A picture block, as the image plugin makes one from an `<img>`. */
function imageBlock(image: Tokens.Image, order: number): MarkdownBlock {
  return {
    id: newId(),
    type: 'Image',
    meta: { order, depth: 0 },
    value: [{ id: newId(), type: 'image', children: [{ text: '' }], props: { nodeType: 'void', src: image.href, alt: image.text, srcSet: null, bgColor: null, fit: 'contain', sizes: { width: 650, height: 500 } } }],
  };
}

function list(token: Tokens.List, depth: number, walk: Walk, quote: boolean): void {
  for (const item of token.items) {
    const type = item.task ? 'TodoList' : token.ordered ? 'NumberedList' : 'BulletedList';
    const own = item.tokens.filter((t) => t.type !== 'list');
    const inner = own.flatMap((t) => (t.type === 'text' || t.type === 'paragraph' ? [t] : []));
    const children = withTextAround(inner.flatMap((t) => inlines([t])));
    walk.blocks.push(block(type, children, Math.min(depth, 6), walk.blocks.length, item.task ? { checked: item.checked === true } : {}));
    for (const nested of item.tokens) {
      if (nested.type === 'list') list(nested as Tokens.List, depth + 1, walk, quote);
      else if (nested.type === 'code') walkTokens([nested], walk, false);
    }
  }
}

function walkTokens(tokens: Token[], walk: Walk, quote: boolean): void {
  for (const token of tokens) {
    const order = walk.blocks.length;
    switch (token.type) {
      case 'heading': {
        const heading = token as Tokens.Heading;
        walk.blocks.push(block(HEADING_TYPES[Math.min(heading.depth, 3) - 1] ?? 'HeadingThree', inlines(heading.tokens), 0, order));
        break;
      }
      case 'paragraph': {
        const images = quote ? null : onlyImages((token as Tokens.Paragraph).tokens);
        if (images) for (const image of images) walk.blocks.push(imageBlock(image, walk.blocks.length));
        else walk.blocks.push(block(quote ? 'Blockquote' : 'Paragraph', inlines((token as Tokens.Paragraph).tokens), 0, order));
        break;
      }
      case 'text':
        walk.blocks.push(block(quote ? 'Blockquote' : 'Paragraph', inlines([token]), 0, order));
        break;
      case 'list':
        list(token as Tokens.List, 0, walk, quote);
        break;
      case 'blockquote':
        walkTokens((token as Tokens.Blockquote).tokens, walk, true);
        break;
      case 'code': {
        const code = token as Tokens.Code;
        walk.blocks.push({
          id: newId(),
          type: 'Code',
          meta: { order, depth: 0 },
          value: [{ id: newId(), type: 'code', children: [{ text: code.text }], props: { nodeType: 'block', language: (code.lang ?? '').split(/\s/)[0] ?? '' } }],
        });
        break;
      }
      case 'hr':
        walk.blocks.push({
          id: newId(),
          type: 'Divider',
          meta: { order, depth: 0 },
          value: [{ id: newId(), type: 'divider', children: [{ text: '' }], props: { nodeType: 'void', theme: 'solid', color: '#EFEFEE' } }],
        });
        break;
      case 'table':
        walk.blocks.push(tableBlock(token as Tokens.Table, order));
        break;
      case 'space':
        break;
      default: {
        const text = (token as { text?: string }).text ?? token.raw;
        if (text.trim() !== '') walk.blocks.push(block('Paragraph', [{ text: text.trim() }], 0, order));
      }
    }
  }
}

/** The blocks for a Markdown text, in order from 0. */
export function markdownToBlocks(markdown: string): MarkdownBlock[] {
  const walk: Walk = { blocks: [] };
  walkTokens(new Lexer({ gfm: true, breaks: false }).lex(markdown.replace(/\r\n?/g, '\n')), walk, false);
  return walk.blocks;
}

/**
 * The blocks for plain text (no Markdown): one paragraph per run of lines, runs split by a blank line; the lines of a run stay one
 * paragraph with line breaks, as they read in the text it came from. Nothing in it is read as Markdown.
 */
export function plainTextToBlocks(text: string): MarkdownBlock[] {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n[ \t]*\n/)
    .map((run) => run.replace(/^\n+|\s+$/g, ''))
    .filter((run) => run.trim() !== '')
    .map((run, order) => block('Paragraph', [{ text: run }], 0, order));
}

const BLOCK_SYNTAX = [/^ {0,3}#{1,6}\s+\S/m, /^ {0,3}(?:[-*+]|\d{1,9}[.)])\s+\S/m, /^ {0,3}>\s?\S/m, /^ {0,3}(?:```|~~~)/m, /^ {0,3}\|.*\|\s*\n\s*\|?\s*:?-{2,}/m, /^ {0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/m];
const INLINE_SYNTAX = [/!\[[^\]\n]*\]\((?:https?:|\/)[^)\s]*\)/, /\*\*[^*\n]+\*\*/, /(^|[\s(])_[^_\n]+_([\s).,;:!?]|$)/, /\[[^\]\n]+\]\((?:https?:|mailto:|\/|#)[^)\s]*\)/, /`[^`\n]+`/, /~~[^~\n]+~~/];

/** Whether pasted plain text carries Markdown worth converting. Plain prose stays as it is. */
export function looksLikeMarkdown(text: string): boolean {
  if (text.trim() === '') return false;
  return BLOCK_SYNTAX.some((pattern) => pattern.test(text)) || INLINE_SYNTAX.some((pattern) => pattern.test(text));
}
