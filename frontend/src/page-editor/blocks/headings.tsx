/**
 * @file headings.tsx
 * @description The three headings: Enter at the end of one starts a paragraph, Backspace at its start joins it to the block above
 * (the kernel's), and `#`, `##`, `###` with Space make a paragraph one. Each has its level in the page's outline.
 * Used by: blocks/index.
 */
/* eslint-disable react-refresh/only-export-components -- a block type module exports its definition, which holds its views (hot reload falls back to a full reload) */
import type { TextBlockDef, TextRenderProps } from './contract';
import { nestInToggle } from './behaviours';

function HeadingOneView({ attributes, children, element }: TextRenderProps) {
  return <h1 {...attributes} data-element-type={element.type}>{children}</h1>;
}
function HeadingTwoView({ attributes, children, element }: TextRenderProps) {
  return <h2 {...attributes} data-element-type={element.type}>{children}</h2>;
}
function HeadingThreeView({ attributes, children, element }: TextRenderProps) {
  return <h3 {...attributes} data-element-type={element.type}>{children}</h3>;
}

const keys: TextBlockDef['keys'] = {
  // The second half of a heading split at its end is the paragraph under it; split in the middle it stays a heading.
  afterSplit: (next) => {
    if (next.atEnd) next.setType('Paragraph');
  },
  tab: nestInToggle,
};

const heading = (level: 1 | 2 | 3, type: string, element: string, Render: TextBlockDef['Render'], description: string, aliases: string[]): TextBlockDef => ({
  kind: 'text',
  type,
  element,
  // Yoopta's heading plugins give a level 2 and 3 heading `withAnchor: false` (unused, but part of the stored shape); a level 1 none.
  defaultProps: () => (level === 1 ? { nodeType: 'block' } : { nodeType: 'block', withAnchor: false }),
  Render,
  keys,
  rewritable: true,
  outlineLevel: level,
  shortcuts: { space: new RegExp(`^${'#'.repeat(level)}$`), words: [`h${level}`, '#'.repeat(level)] },
  slash: { title: `Heading ${level}`, description, group: 'Text', icon: `mono:H${level}`, shortcut: '#'.repeat(level), aliases },
});

export const headingOne = heading(1, 'HeadingOne', 'heading-one', HeadingOneView, 'Large heading', ['h1', 'heading1', 'title', 'heading']);
export const headingTwo = heading(2, 'HeadingTwo', 'heading-two', HeadingTwoView, 'Medium heading', ['h2', 'heading2', 'subtitle', 'heading']);
export const headingThree = heading(3, 'HeadingThree', 'heading-three', HeadingThreeView, 'Small heading', ['h3', 'heading3', 'heading']);
