/**
 * @file text.tsx
 * @description The plain text blocks: paragraph (the kernel's default behaviour) and quote (Enter on an empty one makes it a
 * paragraph; Backspace at its start joins it to the block above, the kernel's). Both move into a toggle above with Tab. The callout has its own module (callout.tsx).
 * Used by: blocks/index.
 */
/* eslint-disable react-refresh/only-export-components -- a block type module exports its definition, which holds its views (hot reload falls back to a full reload) */
import type { TextBlockDef, TextRenderProps } from './contract';
import { nestInToggle, paragraphWhenEmpty } from './behaviours';

function ParagraphView({ attributes, children, element }: TextRenderProps) {
  return <p {...attributes} data-element-type={element.type}>{children}</p>;
}

function QuoteView({ attributes, children, element }: TextRenderProps) {
  return <blockquote {...attributes} data-element-type={element.type}>{children}</blockquote>;
}

export const paragraph: TextBlockDef = {
  kind: 'text',
  type: 'Paragraph',
  element: 'paragraph',
  defaultProps: () => ({ nodeType: 'block' }),
  Render: ParagraphView,
  rewritable: true,
  keys: { tab: nestInToggle },
  shortcuts: { words: ['p', 'text'] },
  slash: { title: 'Text', description: 'Plain text block', group: 'Text', icon: 'line:text', aliases: ['p', 'plain', 'paragraph', 'text'] },
};

export const blockquote: TextBlockDef = {
  kind: 'text',
  type: 'Blockquote',
  element: 'blockquote',
  defaultProps: () => ({ nodeType: 'block' }),
  Render: QuoteView,
  rewritable: true,
  keys: { enter: paragraphWhenEmpty, tab: nestInToggle },
  shortcuts: { space: /^>$/, words: ['>'] },
  slash: { title: 'Quote', description: 'Capture a quote', group: 'Text', icon: 'quote', aliases: ['quote', 'blockquote', 'cite'] },
};
